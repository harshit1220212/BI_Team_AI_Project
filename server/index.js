require('dotenv').config();
const express = require('express');
const path = require('path');
const helmet = require('helmet');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const { sql, getPool } = require('./db');

const app = express();
const port = Number(process.env.PORT || 3000);
const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 8 * 60 * 60 * 1000 };
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", 'https://fonts.googleapis.com'], fontSrc: ["'self'", 'https://fonts.gstatic.com'], connectSrc: ["'self'"], imgSrc: ["'self'", 'data:'], objectSrc: ["'none'"], frameAncestors: ["'none'"], upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null } } }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
const allowedOrigins = new Set([
  ...(process.env.ALLOWED_ORIGINS || '').split(','),
  process.env.ALLOWED_ORIGIN || ''
].map(origin => origin.trim()).filter(Boolean));
if (!allowedOrigins.size) allowedOrigins.add(`http://localhost:${port}`);
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && !allowedOrigins.has(origin)) return res.status(403).json({ error: 'Origin not allowed.' });
  if (origin && allowedOrigins.has(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

function signToken(user) {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be configured with at least 32 characters.');
  return jwt.sign({ sub: user.UserID, role: user.Role, username: user.Username }, process.env.JWT_SECRET, { expiresIn: '8h', issuer: 'bi-team-ai', audience: 'bi-team-ai' });
}
async function auth(req, res, next) {
  const token = req.cookies.bi_session;
  if (!token) return res.status(401).json({ error: 'Please log in.' });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET, { issuer: 'bi-team-ai', audience: 'bi-team-ai' });
  } catch {
    res.clearCookie('bi_session', cookieOptions);
    return res.status(401).json({ error: 'Your session has expired. Please log in again.' });
  }
  try {
    const current = await (await getPool()).request().input('id', sql.Int, req.user.sub).query('SELECT Role, IsActive FROM dbo.Users WHERE UserID=@id');
    if (!current.recordset[0] || !current.recordset[0].IsActive) { res.clearCookie('bi_session', cookieOptions); return res.status(401).json({ error: 'Account unavailable.' }); }
    req.user.role = current.recordset[0].Role;
    next();
  } catch (error) { next(error); }
}
function admin(req, res, next) { if (req.user.role !== 'Admin') return res.status(403).json({ error: 'Administrator access required.' }); next(); }
const validText = (value, max = 100000) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;

app.post('/api/auth/login', async (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    if (!validText(username, 80) || !validText(password, 200)) return res.status(400).json({ error: 'Enter a valid username and password.' });
    const pool = await getPool();
    const result = await pool.request().input('username', sql.NVarChar(80), username.trim()).query('SELECT UserID, Username, PasswordHash, Role, IsActive, CreatedAt FROM dbo.Users WHERE Username = @username');
    const user = result.recordset[0];
    if (!user || !user.IsActive || !(await bcrypt.compare(password, user.PasswordHash))) return res.status(401).json({ error: 'Invalid username or password.' });
    res.cookie('bi_session', signToken(user), cookieOptions).json({ user: { id: user.UserID, username: user.Username, role: user.Role, createdAt: user.CreatedAt } });
  } catch (error) { next(error); }
});
app.post('/api/auth/logout', (_req, res) => res.clearCookie('bi_session', cookieOptions).json({ ok: true }));
app.get('/api/auth/me', auth, async (req, res, next) => {
  try {
    const result = await (await getPool()).request().input('id', sql.Int, req.user.sub).query('SELECT UserID, Username, Role, IsActive, CreatedAt FROM dbo.Users WHERE UserID = @id');
    const user = result.recordset[0];
    if (!user || !user.IsActive) return res.status(401).json({ error: 'Account unavailable.' });
    res.json({ user: { id: user.UserID, username: user.Username, role: user.Role, createdAt: user.CreatedAt } });
  } catch (error) { next(error); }
});

app.get('/api/conversations', auth, async (req, res, next) => {
  try {
    const result = await (await getPool()).request().input('uid', sql.Int, req.user.sub).query('SELECT c.ConversationID AS id, c.Title AS title, c.CreatedAt AS createdAt, c.UpdatedAt AS updatedAt FROM dbo.Conversations c WHERE c.UserID=@uid ORDER BY c.UpdatedAt DESC');
    res.json({ conversations: result.recordset });
  } catch (error) { next(error); }
});
app.get('/api/conversations/:id', auth, async (req, res, next) => {
  try {
    const id = Number(req.params.id); if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid conversation.' });
    const pool = await getPool();
    const convo = await pool.request().input('id', sql.BigInt, id).input('uid', sql.Int, req.user.sub).query('SELECT ConversationID AS id, Title AS title, CreatedAt AS createdAt, UpdatedAt AS updatedAt FROM dbo.Conversations WHERE ConversationID=@id AND UserID=@uid');
    if (!convo.recordset[0]) return res.status(404).json({ error: 'Conversation not found.' });
    const messages = await pool.request().input('id', sql.BigInt, id).input('uid', sql.Int, req.user.sub).query('SELECT MessageID AS id, Role AS role, Content AS content, CreatedAt AS createdAt FROM dbo.Messages WHERE ConversationID=@id AND UserID=@uid ORDER BY CreatedAt, MessageID');
    res.json({ conversation: convo.recordset[0], messages: messages.recordset });
  } catch (error) { next(error); }
});
app.delete('/api/conversations/:id', auth, async (req, res, next) => {
  try { const out = await (await getPool()).request().input('id', sql.BigInt, Number(req.params.id)).input('uid', sql.Int, req.user.sub).query('DELETE FROM dbo.Conversations WHERE ConversationID=@id AND UserID=@uid'); res.json({ deleted: out.rowsAffected[0] > 0 }); }
  catch (error) { next(error); }
});
app.post('/api/chat', auth, async (req, res, next) => {
  const { conversationId, content } = req.body || {};
  if (!validText(content, 20000)) return res.status(400).json({ error: 'Message must contain 1 to 20,000 characters.' });
  let pool; let transaction;
  try {
    pool = await getPool(); transaction = new sql.Transaction(pool); await transaction.begin();
    let id = Number(conversationId);
    if (Number.isSafeInteger(id) && id > 0) {
      const owned = await new sql.Request(transaction).input('id', sql.BigInt, id).input('uid', sql.Int, req.user.sub).query('SELECT ConversationID FROM dbo.Conversations WHERE ConversationID=@id AND UserID=@uid');
      if (!owned.recordset[0]) { await transaction.rollback(); return res.status(404).json({ error: 'Conversation not found.' }); }
    } else {
      const title = content.trim().replace(/\s+/g, ' ').slice(0, 180);
      const created = await new sql.Request(transaction).input('uid', sql.Int, req.user.sub).input('title', sql.NVarChar(200), title).query('INSERT dbo.Conversations(UserID,Title) OUTPUT INSERTED.ConversationID AS id VALUES(@uid,@title)');
      id = created.recordset[0].id;
    }
    await new sql.Request(transaction).input('id', sql.BigInt, id).input('uid', sql.Int, req.user.sub).input('content', sql.NVarChar(sql.MAX), content).query("INSERT dbo.Messages(ConversationID,UserID,Role,Content) VALUES(@id,@uid,N'User',@content)");
    await new sql.Request(transaction).input('id', sql.BigInt, id).input('uid', sql.Int, req.user.sub).query('UPDATE dbo.Conversations SET UpdatedAt=SYSUTCDATETIME() WHERE ConversationID=@id AND UserID=@uid');
    const history = await new sql.Request(transaction).input('id', sql.BigInt, id).input('uid', sql.Int, req.user.sub).query('SELECT Role AS role, Content AS content FROM dbo.Messages WHERE ConversationID=@id AND UserID=@uid ORDER BY CreatedAt, MessageID');
    await transaction.commit();
    const ai = await fetch(process.env.AI_API_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'qwen3:8b', think: false, stream: false, messages: history.recordset.map(m => ({ role: m.role.toLowerCase(), content: m.content })) }), signal: AbortSignal.timeout(120000) });
    if (!ai.ok) throw new Error(`AI service returned HTTP ${ai.status}.`);
    const data = await ai.json(); const answer = data?.message?.content;
    if (typeof answer !== 'string' || !answer.trim()) throw new Error('AI response did not include message content.');
    await pool.request().input('id', sql.BigInt, id).input('uid', sql.Int, req.user.sub).input('content', sql.NVarChar(sql.MAX), answer).query("INSERT dbo.Messages(ConversationID,UserID,Role,Content) VALUES(@id,@uid,N'Assistant',@content); UPDATE dbo.Conversations SET UpdatedAt=SYSUTCDATETIME() WHERE ConversationID=@id AND UserID=@uid");
    res.json({ conversationId: id, answer });
  } catch (error) { if (transaction && transaction._aborted !== true) { try { await transaction.rollback(); } catch {} } next(error); }
});

app.get('/api/admin/overview', auth, admin, async (_req, res, next) => {
  try { const result = await (await getPool()).request().query('SELECT (SELECT COUNT(*) FROM dbo.Users) AS totalUsers,(SELECT COUNT(*) FROM dbo.Users WHERE IsActive=1) AS activeUsers,(SELECT COUNT(*) FROM dbo.Users WHERE IsActive=0) AS inactiveUsers,(SELECT COUNT(*) FROM dbo.Conversations) AS totalConversations,(SELECT COUNT(*) FROM dbo.Messages) AS totalMessages'); res.json(result.recordset[0]); } catch (error) { next(error); }
});
app.get('/api/admin/users', auth, admin, async (req, res, next) => {
  try { const q = typeof req.query.q === 'string' ? req.query.q.slice(0,80) : ''; const out = await (await getPool()).request().input('q', sql.NVarChar(80), `%${q}%`).query('SELECT u.UserID AS id,u.Username AS username,u.Role AS role,u.IsActive AS isActive,u.CreatedAt AS createdAt,COUNT(DISTINCT c.ConversationID) AS conversationCount,COUNT(m.MessageID) AS messageCount FROM dbo.Users u LEFT JOIN dbo.Conversations c ON c.UserID=u.UserID LEFT JOIN dbo.Messages m ON m.ConversationID=c.ConversationID WHERE u.Username LIKE @q GROUP BY u.UserID,u.Username,u.Role,u.IsActive,u.CreatedAt ORDER BY u.Username'); res.json({ users: out.recordset }); } catch (error) { next(error); }
});
app.post('/api/admin/users', auth, admin, async (req, res, next) => {
  try {
    const { username, password, role } = req.body || {};
    if (!validText(username,80) || !/^[\w.@+-]{3,80}$/.test(username) || !validText(password,200) || password.length < 12 || !['Admin','User'].includes(role)) return res.status(400).json({ error: 'Use a 3–80 character username, a password of at least 12 characters, and a valid role.' });
    const hash = await bcrypt.hash(password, 12);
    const out = await (await getPool()).request().input('username',sql.NVarChar(80),username.trim()).input('hash',sql.NVarChar(255),hash).input('role',sql.NVarChar(10),role).query('INSERT dbo.Users(Username,PasswordHash,Role) OUTPUT INSERTED.UserID AS id,INSERTED.Username AS username,INSERTED.Role AS role,INSERTED.IsActive AS isActive VALUES(@username,@hash,@role)');
    res.status(201).json({ user: out.recordset[0] });
  } catch(error) { if (error.number === 2627 || error.number === 2601) return res.status(409).json({ error:'That username is already registered.' }); next(error); }
});
app.patch('/api/admin/users/:id', auth, admin, async (req, res, next) => {
  try { const id=Number(req.params.id); const {isActive,role,password}=req.body||{}; if(!Number.isSafeInteger(id)||id<1||(![true,false].includes(isActive)&&!['Admin','User'].includes(role)&&!validText(password,200))) return res.status(400).json({error:'Provide an active status, role, or new password.'});
    const request=(await getPool()).request().input('id',sql.Int,id); let set='';
    if([true,false].includes(isActive)){request.input('active',sql.Bit,isActive);set='IsActive=@active';}
    if(['Admin','User'].includes(role)){request.input('role',sql.NVarChar(10),role);set+=(set?',':'')+'Role=@role';}
    if(validText(password,200)){if(password.length<12)return res.status(400).json({error:'Password must contain at least 12 characters.'}); request.input('hash',sql.NVarChar(255),await bcrypt.hash(password,12));set+=(set?',':'')+'PasswordHash=@hash';}
    set+=',UpdatedAt=SYSUTCDATETIME()'; const out=await request.query(`UPDATE dbo.Users SET ${set} OUTPUT INSERTED.UserID AS id,INSERTED.Username AS username,INSERTED.Role AS role,INSERTED.IsActive AS isActive WHERE UserID=@id`); if(!out.recordset[0])return res.status(404).json({error:'User not found.'});res.json({user:out.recordset[0]});
  }catch(error){next(error);}
});
app.delete('/api/admin/users/:id', auth, admin, async (req,res,next)=>{try{const id=Number(req.params.id);if(id===Number(req.user.sub))return res.status(400).json({error:'You cannot delete your own account.'});const pool=await getPool(),tx=new sql.Transaction(pool);await tx.begin();await new sql.Request(tx).input('id',sql.Int,id).query('DELETE m FROM dbo.Messages m JOIN dbo.Conversations c ON c.ConversationID=m.ConversationID WHERE c.UserID=@id; DELETE dbo.Conversations WHERE UserID=@id; DELETE dbo.Users WHERE UserID=@id');await tx.commit();res.json({deleted:true});}catch(error){next(error);}});
app.get('/api/admin/users/:id/conversations', auth, admin, async(req,res,next)=>{try{const id=Number(req.params.id);const out=await(await getPool()).request().input('uid',sql.Int,id).query('SELECT ConversationID AS id,Title AS title,CreatedAt AS createdAt,UpdatedAt AS updatedAt FROM dbo.Conversations WHERE UserID=@uid ORDER BY UpdatedAt DESC');res.json({conversations:out.recordset});}catch(error){next(error);}});
app.get('/api/admin/conversations/:id', auth, admin, async(req,res,next)=>{try{const id=Number(req.params.id);const pool=await getPool();const c=await pool.request().input('id',sql.BigInt,id).query('SELECT c.ConversationID AS id,c.Title AS title,c.UserID AS userId,u.Username AS username,c.CreatedAt AS createdAt FROM dbo.Conversations c JOIN dbo.Users u ON u.UserID=c.UserID WHERE c.ConversationID=@id');if(!c.recordset[0])return res.status(404).json({error:'Conversation not found.'});const m=await pool.request().input('id',sql.BigInt,id).query('SELECT Role AS role,Content AS content,CreatedAt AS createdAt FROM dbo.Messages WHERE ConversationID=@id ORDER BY CreatedAt,MessageID');res.json({conversation:c.recordset[0],messages:m.recordset});}catch(error){next(error);}});

// Publish only browser assets. Serving the project root here exposes server and
// database source files over the LAN along with the frontend.
const publicFiles = new Set(['index.html', 'login.html', 'admin.html', 'styles.css', 'auth.css', 'app.js', 'login.js', 'admin.js']);
function sendPublicFile(res, file, next) {
  res.sendFile(path.join(__dirname, '..', file), {}, error => { if (error) next(error); });
}
app.get('/', (_req, res, next) => sendPublicFile(res, 'index.html', next));
app.get('/:file', (req, res, next) => {
  if (!publicFiles.has(req.params.file)) return next();
  sendPublicFile(res, req.params.file, next);
});
app.use((_req, res) => res.status(404).send('Not found'));
app.use((error,_req,res,_next)=>{
  const status = error.code === 'ELOGIN' ? 503 : 500;
  const message = error.code === 'ELOGIN'
    ? 'SQL Server rejected DB_USER/DB_PASSWORD from .env. Check these credentials against the working DBeaver SQL Server login.'
    : process.env.NODE_ENV === 'production' ? 'The request could not be completed.' : error.message || 'Internal server error.';
  console.error(`[BI Team AI] ${error.code || 'ERROR'}: ${message}`);
  res.status(status).json({ error: message });
});
app.listen(port,()=>console.log(`BI Team AI listening on http://localhost:${port}`));
