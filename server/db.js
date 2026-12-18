const sql = require('mssql');

let poolPromise;
function getPool() {
  if (!poolPromise) {
    poolPromise = new sql.ConnectionPool({
      server: process.env.DB_SERVER,
      port: Number(process.env.DB_PORT || 1433),
      database: process.env.DB_NAME || 'BI_Team_AI',
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      options: {
        encrypt: process.env.DB_ENCRYPT !== 'false',
        trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE === 'true',
        serverName: process.env.DB_TLS_SERVER_NAME || undefined,
        enableArithAbort: true
      },
      pool: { max: 10, min: 0, idleTimeoutMillis: 30000 },
      requestTimeout: 30000
    }).connect().catch((error) => { poolPromise = null; throw error; });
  }
  return poolPromise;
}
module.exports = { sql, getPool };
