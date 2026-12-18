require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { sql } = require('../server/db');

function config(database) {
  return {
    server: process.env.DB_SERVER,
    port: Number(process.env.DB_PORT || 1433),
    database,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    options: {
      encrypt: process.env.DB_ENCRYPT !== 'false',
      trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE === 'true',
      serverName: process.env.DB_TLS_SERVER_NAME || undefined,
      enableArithAbort: true
    },
    connectionTimeout: 15000,
    requestTimeout: 30000
  };
}

(async () => {
  for (const key of ['DB_SERVER', 'DB_USER', 'DB_PASSWORD']) {
    if (!process.env[key]) throw new Error(`${key} is required in .env.`);
  }

  // Connect to master only to issue the CREATE DATABASE command. No application
  // tables or application data are ever created in the system database.
  const serverPool = await new sql.ConnectionPool(config('master')).connect();
  const found = await serverPool.request()
    .input('dbName', sql.NVarChar(128), 'BI_Team_AI')
    .query('SELECT DB_ID(@dbName) AS databaseId');
  const exists = found.recordset[0].databaseId !== null;
  if (!exists) {
    await serverPool.request().query('CREATE DATABASE [BI_Team_AI]');
    console.log('Created database BI_Team_AI.');
  } else {
    console.log('Database BI_Team_AI already exists; preserving its data.');
  }
  await serverPool.close();

  const appPool = await new sql.ConnectionPool(config('BI_Team_AI')).connect();
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  const batches = schema.split(/^\s*GO\s*;?\s*$/gim).map(s => s.trim()).filter(Boolean);
  for (const batch of batches) await appPool.request().batch(batch);

  const verify = await appPool.request().query(`
    SELECT DB_NAME() AS databaseName,
      (SELECT COUNT(*) FROM sys.tables WHERE schema_id=SCHEMA_ID(N'dbo') AND name IN (N'Users',N'Conversations',N'Messages')) AS appTableCount,
      (SELECT COUNT(*) FROM sys.foreign_keys WHERE name IN (N'FK_Conversations_Users',N'FK_Messages_Conversations',N'FK_Messages_Users')) AS foreignKeyCount,
      (SELECT COUNT(*) FROM sys.indexes WHERE name IN (N'IX_Conversations_User_Updated',N'IX_Messages_Conversation_Created',N'IX_Messages_User')) AS indexCount`);
  const result = verify.recordset[0];
  console.log(`Schema verified in ${result.databaseName}: ${result.appTableCount} tables, ${result.foreignKeyCount} foreign keys, ${result.indexCount} indexes.`);
  if (result.databaseName !== 'BI_Team_AI' || result.appTableCount !== 3 || result.foreignKeyCount !== 3 || result.indexCount !== 3) {
    throw new Error('Schema verification did not find all expected application tables, foreign keys, and indexes.');
  }
  await appPool.close();
})().catch(error => {
  if (error.code === 'ELOGIN') {
    console.error('Database setup failed: SQL Server rejected DB_USER/DB_PASSWORD from .env. DBeaver may be using a different saved password; update .env locally and retry.');
  } else if (error.code === 'EINSTLOOKUP' || error.code === 'ESOCKET') {
    console.error(`Database setup failed: could not reach the SQL Server at DB_SERVER/DB_PORT. Check the server, port, and network. (${error.message})`);
  } else {
    console.error(`Database setup failed: ${error.message}`);
  }
  process.exit(1);
});
