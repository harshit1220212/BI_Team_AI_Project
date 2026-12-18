require('dotenv').config();
const bcrypt = require('bcryptjs');
const { sql, getPool } = require('../server/db');
(async () => {
  const username = process.env.INITIAL_ADMIN_USERNAME, password = process.env.INITIAL_ADMIN_PASSWORD;
  if (!username || !password || password.length < 12) throw new Error('Set INITIAL_ADMIN_USERNAME and a 12+ character INITIAL_ADMIN_PASSWORD temporarily in .env.');
  const pool = await getPool(), hash = await bcrypt.hash(password, 12);
  await pool.request().input('username', sql.NVarChar(80), username).input('hash', sql.NVarChar(255), hash).query("IF NOT EXISTS (SELECT 1 FROM dbo.Users WHERE Role=N'Admin') INSERT dbo.Users(Username,PasswordHash,Role) VALUES(@username,@hash,N'Admin') ELSE THROW 50001, 'An Admin account already exists.', 1;");
  await pool.close(); console.log('Initial administrator created. Remove the temporary INITIAL_ADMIN_PASSWORD from .env.');
})().catch(error => { console.error(error.message); process.exit(1); });
