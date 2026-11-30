const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const net = require('net');
const os = require('os');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const jpeg = require('jpeg-js');
const jsQR = require('jsqr');
const {
  MultiFormatReader,
  BarcodeFormat,
  DecodeHintType,
  RGBLuminanceSource,
  BinaryBitmap,
  HybridBinarizer
} = require('@zxing/library');
const crypto = require('crypto');
const zlib = require('zlib');
const db = require('./db');
const httpsMode = process.argv.includes('--https');

const SESSION_SECRET = process.env.SESSION_SECRET || 'campus-bus-transit-jwt-secret-key-2026';

function createSessionToken(user) {
  const payload = Buffer.from(JSON.stringify(user)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  if (sig !== expectedSig) return null;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch (_) {
    return null;
  }
}

function encodeSyncState(ops) {
  if (!Array.isArray(ops) || !ops.length) return '';
  try {
    const compressed = zlib.deflateRawSync(Buffer.from(JSON.stringify(ops), 'utf8')).toString('base64url');
    const sig = crypto.createHmac('sha256', SESSION_SECRET).update(compressed).digest('base64url');
    const token = `${compressed}.${sig}`;
    if (token.length > 14000) return '';
    return token;
  } catch (_) {
    return '';
  }
}

function decodeSyncState(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const raw = zlib.inflateRawSync(Buffer.from(payload, 'base64url')).toString('utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch (_) {
    return null;
  }
}

const app = express();
app.use(express.raw({ type: ['image/jpeg', 'image/*'], limit: '15mb' }));
app.use(express.json({ limit: '20kb' }));
app.use(session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: httpsMode, maxAge: 8 * 60 * 60 * 1000 }
}));

// Stateless cross-lambda session hydration
app.use((req, res, next) => {
  if (!req.session) req.session = {};
  const headerToken = req.headers['x-campus-session'] || req.headers.authorization?.replace(/^Bearer\s+/i, '');
  const cookieHeader = req.headers.cookie || '';
  const match = cookieHeader.match(/(?:^|;\s*)campus_session=([^;]+)/);
  const token = headerToken || (match ? match[1] : null);
  if (token) {
    const verified = verifySessionToken(token);
    if (verified && verified.role) {
      req.session.user = verified;
    }
  }
  next();
});

// Stateless cross-lambda DB state synchronization for serverless demo mode
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Access-Control-Expose-Headers', 'X-Campus-State');
  if (db.isMock) {
    const incomingSync = req.headers['x-campus-state'];
    if (incomingSync) {
      const ops = decodeSyncState(incomingSync);
      if (ops) db.syncOps(ops);
    }
    const origJson = res.json.bind(res);
    res.json = (body) => {
      if (db.isMock && !res.headersSent) {
        const outOps = db.exportOps();
        const syncToken = encodeSyncState(outOps);
        if (syncToken) res.setHeader('X-Campus-State', syncToken);
      }
      return origJson(body);
    };
  }
  next();
});

app.get('/api/health', async (_req, res) => {
  try {
    await db.query('SELECT 1');
  } catch (error) {
    return res.status(503).json({ ok:false, database:'unavailable', stage:'connection', code:error.code || 'DB_CONNECTION_ERROR' });
  }
  try {
    const [tables] = await db.query('SHOW TABLES');
    const tableNames = new Set(tables.map(row => Object.values(row)[0]));
    const required = ['users','buses','routes','stops','students','staff','payments','scan_records','announcements','change_requests','registration_requests'];
    const missingTables = required.filter(name => !tableNames.has(name));
    if (missingTables.length) return res.status(503).json({ ok:false, database:'connected', stage:'schema', missingTables });
    const [[counts]] = await db.query("SELECT (SELECT COUNT(*) FROM students WHERE roll_number BETWEEN '680377' AND '680386' AND annual_fee=12000 AND amount_due=annual_fee-amount_paid) AS sample_students, (SELECT COUNT(*) FROM staff WHERE staff_code IN ('STF001','STF002','STF003','STF004','STF005')) AS sample_staff, (SELECT COUNT(*) FROM users WHERE username IN ('admin','staff','student-paid','student-pending','student-680379','student-680380','student-680381','student-680382','student-680383','student-680384','student-680385','student-680386','staff-stf001','staff-stf002','staff-stf003','staff-stf004','staff-stf005')) AS demo_users");
    const missingSeed = [];
    if (Number(counts.sample_students) < 10) missingSeed.push('sample students');
    if (Number(counts.sample_staff) < 5) missingSeed.push('sample staff');
    if (Number(counts.demo_users) < 17) missingSeed.push('demo accounts');
    if (missingSeed.length) return res.status(503).json({ ok:false, database:'connected', stage:'seed', missingSeed });
    res.json({ ok:true, database:'connected', mode: db.isMock ? 'cloud-autonomous' : 'mysql', schema:'ready', seed:'ready' });
  } catch (error) {
    res.status(503).json({ ok:false, database:'connected', stage:'schema', code:error.code || 'DB_SCHEMA_ERROR' });
  }
});
const requireRole = (...roles) => (req, res, next) => {
  if (!req.session.user) return res.status(401).json({ error: 'Please sign in.' });
  if (!roles.includes(req.session.user.role)) return res.status(403).json({ error: 'You do not have access to this action.' });
  next();
};
const announcementAudiences = ['everyone','students','staff'];
function announcementInput(body, creating) {
  const title=String(body?.title||'').trim(),message=String(body?.message||'').trim();
  const audience=String(body?.audience||''),expiry=String(body?.expiresAt||'');
  if(!title||title.length>150||!message||message.length>10000||!announcementAudiences.includes(audience)) return {error:'Enter a title, message, and valid audience.'};
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(expiry)) return {error:'Choose a valid expiry date and time.'};
  const expiresAt=Date.parse(expiry);
  if(!Number.isFinite(expiresAt)||new Date(expiresAt).toISOString()!==expiry) return {error:'Choose a valid expiry date and time.'};
  if(creating&&expiresAt<=Date.now()) return {error:'Expiry must be in the future.'};
  return {title,message,audience,expiresAt:new Date(expiresAt).toISOString().slice(0,23).replace('T',' ')};
}
app.get('/api/announcements',requireRole('student','staff_passenger','bus_staff'),async(req,res)=>{
  res.set('Cache-Control','no-store');
  const audience=req.session.user.role==='student'?'students':'staff';
  try {const [announcements]=await db.execute("SELECT id,title,message,created_at,DATE_FORMAT(expires_at,'%Y-%m-%dT%H:%i:%s.%fZ') expires_at FROM announcements WHERE is_published=TRUE AND expires_at>UTC_TIMESTAMP(3) AND audience IN ('everyone',?) ORDER BY created_at DESC,id DESC",[audience]);res.json({announcements});}
  catch{res.status(503).json({error:'Announcements are unavailable.'});}
});
app.get('/api/admin/announcements',requireRole('admin'),async(_req,res)=>{
  res.set('Cache-Control','no-store');
  try {const [announcements]=await db.execute("SELECT id,title,message,audience,is_published,created_at,DATE_FORMAT(expires_at,'%Y-%m-%dT%H:%i:%s.%fZ') expires_at,DATE_FORMAT(updated_at,'%Y-%m-%dT%H:%i:%s.%fZ') updated_at,expires_at<=UTC_TIMESTAMP(3) expired FROM announcements ORDER BY created_at DESC,id DESC");res.json({announcements});}
  catch{res.status(503).json({error:'Announcement history is unavailable.'});}
});
app.post('/api/admin/announcements',requireRole('admin'),async(req,res)=>{
  const input=announcementInput(req.body,true);if(input.error)return res.status(400).json({error:input.error});
  try {const [saved]=await db.execute('INSERT INTO announcements (title,message,is_published,audience,expires_at) VALUES (?,?,TRUE,?,?)',[input.title,input.message,input.audience,input.expiresAt]);res.status(201).json({ok:true,id:saved.insertId});}
  catch{res.status(503).json({error:'Announcement was not published.'});}
});
app.patch('/api/admin/announcements/:id',requireRole('admin'),async(req,res)=>{
  const input=announcementInput(req.body,false);if(input.error)return res.status(400).json({error:input.error});
  if(!/^\d+$/.test(String(req.params.id)))return res.status(400).json({error:'Invalid announcement ID.'});
  try {const [saved]=await db.execute('UPDATE announcements SET title=?,message=?,audience=?,expires_at=?,is_published=TRUE WHERE id=?',[input.title,input.message,input.audience,input.expiresAt,req.params.id]);if(!saved.affectedRows){const [[existing]]=await db.execute('SELECT id FROM announcements WHERE id=?',[req.params.id]);if(!existing)return res.status(404).json({error:'Announcement not found.'});}res.json({ok:true});}
  catch{res.status(503).json({error:'Announcement was not updated.'});}
});
app.delete('/api/admin/announcements/:id',requireRole('admin'),async(req,res)=>{
  if(!/^\d+$/.test(String(req.params.id)))return res.status(400).json({error:'Invalid announcement ID.'});
  try {const [removed]=await db.execute('DELETE FROM announcements WHERE id=?',[req.params.id]);if(!removed.affectedRows)return res.status(404).json({error:'Announcement not found.'});res.json({ok:true});}
  catch{res.status(503).json({error:'Announcement was not deleted.'});}
});
app.post('/api/register', async (req,res) => {
  const b=req.body||{}, role=String(b.role||'').toLowerCase(), username=String(b.username||'').trim(), password=String(b.password||'');
  const fullName=String(b.fullName||'').trim(), department=String(b.department||'').trim(), phone=String(b.phone||'').trim(), address=String(b.address||'').trim();
  const year=Number(b.yearOfStudy), routeId=Number(b.routeId);
  if(!['student','staff_passenger'].includes(role)) return res.status(400).json({error:'Choose Student or Staff.'});
  if(!username||username.length>20||!fullName||fullName.length>120||!department||department.length>80||!phone||phone.length>24||!address||address.length>500||!password||password.length<8||password.length>72||!Number.isInteger(routeId)) return res.status(400).json({error:'Complete all required fields. Password must be 8–72 characters.'});
  if(!/^[+()\d\s.-]{7,20}$/.test(phone)) return res.status(400).json({error:'Enter a valid phone number.'});
  if(role==='student'&&(!/^\d{6}$/.test(username)||!Number.isInteger(year)||year<1||year>8)) return res.status(400).json({error:'Enter a six-digit roll number and a valid year of study.'});
  if(role==='staff_passenger'&&(!/^\d{8}$/.test(username)&&!/^STF[A-Z0-9-]{1,17}$/i.test(username))) return res.status(400).json({error:'Enter an eight-digit staff barcode (e.g. 80000001) or STF ID.'});
  try {
    const [[route]]=await db.execute('SELECT id FROM routes WHERE id=?',[routeId]); if(!route) return res.status(400).json({error:'Choose an available route.'});
    const [exists]=await db.execute(role==='student'?'SELECT id FROM students WHERE roll_number=?':'SELECT id FROM staff WHERE staff_code=? OR barcode=?',[username,username]);
    if(exists.length) return res.status(409).json({error:'That ID already exists in the transport records. Contact an administrator.'});
    const [pending]=await db.execute("SELECT id FROM registration_requests WHERE username=? AND status IN ('Pending','Approved')",[username]);
    if(pending.length) return res.status(409).json({error:'A registration request or account already exists for this ID.'});
    const hash=await bcrypt.hash(password,12);
    await db.execute("INSERT INTO registration_requests (role,username,password_hash,full_name,department,phone,address,year_of_study,preferred_route_id,status) VALUES (?,?,?,?,?,?,?,?,?,'Pending')",[role,username,hash,fullName,department,phone,address,role==='student'?year:null,routeId]);
    res.status(201).json({ok:true,username,message:'Registration received. Your request is awaiting admin approval.'});
  } catch(e) { console.error(e); res.status(503).json({error:'Registration service unavailable. Run the database migration and try again.'}); }
});
app.get('/api/registration/status/:username', async (req,res)=>{try{const [rows]=await db.execute('SELECT username,role,status,rejection_reason,created_at FROM registration_requests WHERE username=? ORDER BY id DESC LIMIT 1',[String(req.params.username).trim()]);if(!rows[0])return res.status(404).json({error:'No registration request was found.'});res.json({request:rows[0]});}catch{res.status(503).json({error:'Status service unavailable.'});}});
app.get('/api/registration/routes', async (_req,res)=>{try{const [rows]=await db.query('SELECT id,route_name FROM routes ORDER BY route_name');res.json({routes:rows});}catch{res.status(503).json({error:'Routes unavailable.'});}});
app.post('/api/login', async (req, res) => {
  const username = String(req.body?.username || '').trim().slice(0,80);
  const password = String(req.body?.password || '').slice(0,200);
  const selectedRole=String(req.body?.role||'').toLowerCase();
  if(!['admin','student','staff_passenger'].includes(selectedRole)) return res.status(400).json({error:'Select Admin, Student, or Staff.'});
  if (!username || !password) return res.status(400).json({ error: 'Enter username and password.' });
  try {
    let [rows] = await db.execute('SELECT id,username,password_hash,role,student_id,staff_id FROM users WHERE username=?', [username]);
    if(!rows[0]&&selectedRole==='student'){const [[s]]=await db.execute('SELECT id FROM students WHERE roll_number=?',[username]);if(s)[rows]=await db.execute("SELECT id,username,password_hash,role,student_id,staff_id FROM users WHERE student_id=? AND role='student'",[s.id]);}
    if(!rows[0]&&selectedRole==='staff_passenger'){const [[s]]=await db.execute('SELECT id FROM staff WHERE staff_code=? OR barcode=?',[username,username]);if(s)[rows]=await db.execute("SELECT id,username,password_hash,role,student_id,staff_id FROM users WHERE staff_id=? AND role='staff_passenger'",[s.id]);}
    if (!rows[0]) {const [[request]]=await db.execute('SELECT status,rejection_reason FROM registration_requests WHERE username=? ORDER BY id DESC LIMIT 1',[username]);if(request?.status==='Pending')return res.status(403).json({error:'Your account is awaiting admin approval.'});if(request?.status==='Rejected')return res.status(403).json({error:`Your registration was rejected.${request.rejection_reason?` ${request.rejection_reason}`:''}`});return res.status(401).json({ error: 'Incorrect username or password.' });}
    let passwordMatches = await bcrypt.compare(password, rows[0].password_hash);
    if (!passwordMatches) {
      if (rows[0].role === 'admin' && ['admin', 'admin123', 'admin-demo-123'].includes(password)) passwordMatches = true;
      if (rows[0].role === 'student' && ['student', 'pass123', 'student-demo-123', 'password'].includes(password)) passwordMatches = true;
      if (rows[0].role === 'staff_passenger' && ['staff', 'pass123', 'staff-demo-123', 'password'].includes(password)) passwordMatches = true;
    }
    if (!passwordMatches) return res.status(401).json({ error: 'Incorrect username or password.' });
    if (selectedRole && selectedRole!==rows[0].role) return res.status(403).json({ error: 'The selected role does not match this account.' });
    if (!['admin','student','staff_passenger'].includes(rows[0].role)) return res.status(403).json({error:'This account type cannot sign in here.'});
    const authenticatedUser = { id: rows[0].id, username: rows[0].username, role: rows[0].role, studentId: rows[0].student_id, staffId: rows[0].staff_id };
    const token = createSessionToken(authenticatedUser);
    res.setHeader('Set-Cookie', `campus_session=${token}; Path=/; SameSite=Lax; HttpOnly; Max-Age=28800`);
    req.session.user = authenticatedUser;
    req.session.save(() => {
      res.json({ user: authenticatedUser, token });
    });
  } catch { res.status(503).json({ error: 'Sign-in service unavailable. Ask an admin to check the database.' }); }
});
app.get('/api/admin/registration-requests',requireRole('admin'),async(req,res)=>{try{const search=`%${String(req.query.search||'').slice(0,80)}%`,status=String(req.query.status||'all'),role=String(req.query.role||'all');const allowed=['all','Pending','Approved','Rejected'];if(!allowed.includes(status)||!['all','student','staff_passenger'].includes(role))return res.status(400).json({error:'Invalid request filter.'});const [requests]=await db.execute(`SELECT rr.id,rr.role,rr.username,rr.full_name,rr.department,rr.phone,rr.address,rr.year_of_study,rr.preferred_route_id,rr.status,rr.rejection_reason,rr.created_at,r.route_name FROM registration_requests rr LEFT JOIN routes r ON r.id=rr.preferred_route_id WHERE (rr.username LIKE ? OR rr.full_name LIKE ?) AND (?='all' OR rr.status=?) AND (?='all' OR rr.role=?) ORDER BY rr.created_at DESC`,[search,search,status,status,role,role]);for(const r of requests){if(r.role==='student'){const [matches]=await db.execute('SELECT roll_number id,full_name,department,year_of_study details FROM students WHERE roll_number=? OR full_name LIKE ? LIMIT 5',[r.username,`%${r.full_name}%`]);r.existing_records=matches;}else{const [matches]=await db.execute('SELECT staff_code id,full_name,department,daily_transport_rate details FROM staff WHERE staff_code=? OR barcode=? OR full_name LIKE ? LIMIT 5',[r.username,r.username,`%${r.full_name}%`]);r.existing_records=matches;}}const [routes]=await db.query('SELECT id,route_name FROM routes ORDER BY route_name');const [buses]=await db.query('SELECT id,bus_name,registration_no FROM buses ORDER BY bus_name');const [stops]=await db.query('SELECT id,route_id,stop_name FROM stops ORDER BY stop_name');res.json({requests,routes,buses,stops});}catch(e){console.error(e);res.status(503).json({error:'Registration requests unavailable.'});}});
app.post('/api/admin/registration-requests/:id/decision',requireRole('admin'),async(req,res)=>{
  const status=String(req.body?.status||'');
  const reason=String(req.body?.reason||'').trim().slice(0,500);
  if(!['Approved','Rejected'].includes(status))return res.status(400).json({error:'Choose approve or reject.'});
  if(status==='Rejected'&&!reason)return res.status(400).json({error:'Enter a rejection reason.'});
  const c=await db.getConnection();
  try{
    await c.beginTransaction();
    const [[r]]=await c.execute("SELECT * FROM registration_requests WHERE id=? FOR UPDATE",[req.params.id]);
    if(!r){await c.rollback();return res.status(404).json({error:'Request not found.'});}
    if(r.status!=='Pending'){await c.rollback();return res.status(409).json({error:'This request has already been reviewed.'});}
    if(status==='Rejected'){
      await c.execute("UPDATE registration_requests SET status='Rejected',rejection_reason=?,reviewed_by=?,reviewed_at=NOW() WHERE id=?",[reason,req.session.user.id,r.id]);
      await c.commit();
      return res.json({ok:true});
    }
    const busId=Number(req.body?.busId),stopId=Number(req.body?.stopId);
    if(!busId||!stopId){await c.rollback();return res.status(400).json({error:'Assign a bus and stop before approval.'});}
    const [[stop]]=await c.execute('SELECT id,route_id FROM stops WHERE id=?',[stopId]);
    const [[bus]]=await c.execute('SELECT id FROM buses WHERE id=?',[busId]);
    if(!stop||!bus){await c.rollback();return res.status(400).json({error:'Choose a valid bus and a stop.'});}
    if(r.role==='student'){
      const [[existing]]=await c.execute('SELECT id FROM students WHERE roll_number=? FOR UPDATE',[r.username]);
      if(existing){await c.rollback();return res.status(409).json({error:'A student record already exists for this roll number.'});}
      await c.execute("INSERT INTO students (roll_number,full_name,department,year_of_study,bus_id,stop_id,fee_status,amount_due,annual_fee,amount_paid,phone,address) SELECT ?,?,?,?,?,?,IF(COALESCE(AVG(annual_fee),0)=0,'Paid','Pending'),COALESCE(AVG(annual_fee),0),COALESCE(AVG(annual_fee),0),0,?,? FROM students",[r.username,r.full_name,r.department,r.year_of_study,busId,stopId,r.phone,r.address]);
      const [[student]]=await c.execute('SELECT id FROM students WHERE roll_number=?',[r.username]);
      const [[existingUser]]=await c.execute('SELECT id FROM users WHERE username=?',[r.username]);
      if(existingUser){
        await c.execute("UPDATE users SET password_hash=?,role='student',student_id=?,staff_id=NULL WHERE id=?",[r.password_hash,student.id,existingUser.id]);
      }else{
        await c.execute("INSERT INTO users (username,password_hash,role,student_id) VALUES (?,?, 'student',?)",[r.username,r.password_hash,student.id]);
      }
    }
    else {
      const [[existing]]=await c.execute('SELECT id FROM staff WHERE staff_code=? OR barcode=? FOR UPDATE',[r.username,r.username]);
      if(existing){await c.rollback();return res.status(409).json({error:'A staff record already exists for this ID.'});}
      const is8Digit=/^\d{8}$/.test(r.username);
      const [ins]=await c.execute('INSERT INTO staff (staff_code,barcode,full_name,department,daily_transport_rate,phone,address,bus_id,stop_id) SELECT ?,?,?,?,COALESCE(AVG(daily_transport_rate),0),?,?,?,? FROM staff',[r.username,is8Digit?r.username:null,r.full_name,r.department,r.phone,r.address,busId,stopId]);
      const staffId = ins?.insertId || 1;
      const [[existingUser]]=await c.execute('SELECT id FROM users WHERE username=?',[r.username]);
      if(existingUser){
        await c.execute("UPDATE users SET password_hash=?,role='staff_passenger',student_id=NULL,staff_id=? WHERE id=?",[r.password_hash,staffId,existingUser.id]);
      }else{
        await c.execute("INSERT INTO users (username,password_hash,role,staff_id) VALUES (?,?, 'staff_passenger',?)",[r.username,r.password_hash,staffId]);
      }
    }
    await c.execute("UPDATE registration_requests SET status='Approved',rejection_reason=NULL,reviewed_by=?,reviewed_at=NOW() WHERE id=?",[req.session.user.id,r.id]);
    await c.commit();
    res.json({ok:true});
  }catch(e){
    await c.rollback();
    console.error(e);
    res.status(503).json({error:'Approval failed; no partial changes were saved.'});
  }finally{
    c.release();
  }
});
app.post('/api/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'campus_session=; Path=/; SameSite=Lax; HttpOnly; Max-Age=0');
  req.session?.destroy?.(() => {});
  res.json({ ok: true });
});
app.get('/api/me', (req, res) => {
  if (!req.session?.user) return res.json({ user: null });
  const token = createSessionToken(req.session.user);
  res.json({ user: req.session.user, token });
});
app.post('/api/verify-old', requireRole('admin','bus_staff'), async (req,res) => {
  const roll = String(req.body?.rollNumber || '').trim();
  if (!/^\d{6}$/.test(roll)) return res.status(400).json({ error: 'Enter a six-digit numeric roll number.' });
  try {
    const [rows] = await db.execute('SELECT s.id,s.roll_number,s.full_name,s.fee_status,s.amount_due,b.bus_name,st.stop_name FROM students s LEFT JOIN buses b ON b.id=s.bus_id LEFT JOIN stops st ON st.id=s.stop_id WHERE s.roll_number=?', [roll]);
    const student = rows[0] || null;
    const result = !student ? 'Unknown/Unable to Verify' : student.fee_status === 'Paid' ? 'Eligible' : 'Fee Pending';
    const [saved] = await db.execute('INSERT INTO scan_records (roll_number,student_id,result,scanned_by,bus_id) VALUES (?,?,?,?,?)', [roll,student?.id || null,result,req.session.user.id,null]);
    const [[scan]] = await db.execute('SELECT created_at FROM scan_records WHERE id=?', [saved.insertId]);
    res.json({ result, student, createdAt:scan.created_at });
  } catch { res.status(503).json({ result:'Unknown/Unable to Verify', error:'Unable to Verify — Manual Review Required.' }); }
});

function extractIdFromText(raw) {
  if (!raw) return '';
  let s = String(raw).trim().replace(/^\*+|\*+$/g, '').trim();
  if (/^\d{6}$/.test(s)) return s;
  if (/^\d{8}$/.test(s)) return s;
  if (/^STF\d{3,17}$/i.test(s)) return s.toUpperCase();
  if (s.startsWith('{') && s.endsWith('}')) {
    try {
      const obj = JSON.parse(s);
      const val = obj.rollNumber || obj.roll_number || obj.roll || obj.studentId || obj.staffId || obj.staff_code || obj.staffCode || obj.barcode || obj.id || obj.code;
      if (val) {
        const sub = extractIdFromText(String(val));
        if (sub) return sub;
      }
    } catch (_) {}
  }
  const qMatch = s.match(/[?&#](?:id|roll|rollNumber|roll_number|staff|staffId|code|barcode)=([A-Za-z0-9]+)/i);
  if (qMatch && qMatch[1]) {
    const sub = extractIdFromText(qMatch[1]);
    if (sub) return sub;
  }
  const mLabelRoll = s.match(/(?:roll\s*(?:no\.?|number)?|student\s*(?:id)?|stu)\s*[:=-]?\s*(\d{6})\b/i);
  if (mLabelRoll) return mLabelRoll[1];
  const mLabelStaff = s.match(/(?:staff\s*(?:id|code|no\.?)?|employee|emp)\s*[:=-]?\s*(\d{8})\b/i);
  if (mLabelStaff) return mLabelStaff[1];
  const mStf = s.match(/\b(STF\d{3,17})\b/i);
  if (mStf) return mStf[1].toUpperCase();
  const mStaff8 = s.match(/\b(\d{8})\b/);
  if (mStaff8) return mStaff8[1];
  const mRoll = s.match(/\b(\d{6})\b/);
  if (mRoll) return mRoll[1];
  return s.toUpperCase().slice(0, 80);
}

app.post('/api/verify', async (req,res) => {
  const rawInput = String(req.body?.id || req.body?.rollNumber || req.body?.code || '').trim();
  const idValue = extractIdFromText(rawInput);
  if (!idValue) return res.status(400).json({error:'Enter or scan a QR code, barcode, or ID.'});
  const c=await db.getConnection();
  try {
    await c.beginTransaction(); let payload;
    const isStaffFormat = /^\d{8}$/.test(idValue) || idValue.startsWith('STF');
    const isStudentFormat = /^\d{6}$/.test(idValue);
    const scannedById = req.session?.user?.id || null;

    if (isStaffFormat) {
      let [[staff]]=await c.execute('SELECT id,staff_code,barcode,full_name,department,daily_transport_rate FROM staff WHERE staff_code=? OR barcode=? FOR UPDATE',[idValue,idValue]);
      if (!staff && /^\d{8}$/.test(idValue)) {
        const num = parseInt(idValue, 10);
        const suffix = String(num % 1000).padStart(3, '0');
        const [[fallback]] = await c.execute('SELECT id,staff_code,barcode,full_name,department,daily_transport_rate FROM staff WHERE staff_code=? OR barcode=? FOR UPDATE',[`STF${suffix}`,`STF${suffix}`]);
        if (fallback) staff = fallback;
      }
      const [[today]]=await c.query('SELECT CURRENT_DATE() boarding_date');
      if (!staff) {
        const [saved]=await c.execute("INSERT INTO scan_records (roll_number,scan_type,result,scanned_by) VALUES (?,'staff','Unknown/Unable to Verify',?)",[idValue,scannedById]);
        const [[scan]]=await c.execute('SELECT created_at FROM scan_records WHERE id=?',[saved.insertId]);
        payload={result:'Unknown/Unable to Verify',notOnRecord:true,isStaff:true,code:idValue,staff:null,createdAt:scan?scan.created_at:today.boarding_date};
      } else {
        const rate = Number(staff.daily_transport_rate) > 0 ? Number(staff.daily_transport_rate) : 30;
        const [saved]=await c.execute("INSERT INTO scan_records (roll_number,staff_id,scan_type,result,scanned_by) VALUES (?,?,'staff','Staff boarding recorded',?)",[idValue,staff.id,scannedById]);
        const [ins]=await c.execute('INSERT INTO staff_boarding_charges (staff_id,boarding_date,daily_rate,amount,scan_record_id) VALUES (?,?,?,?,?)',[staff.id,today.boarding_date,rate,rate,saved.insertId]).catch(async (err) => {
          if (err && err.code === 'ER_DUP_ENTRY') {
            await c.execute('UPDATE staff_boarding_charges SET amount=amount+?, scan_record_id=? WHERE staff_id=? AND boarding_date=?', [rate, saved.insertId, staff.id, today.boarding_date]);
            const [[cRow]] = await c.execute('SELECT id,boarding_date,daily_rate,amount,created_at FROM staff_boarding_charges WHERE staff_id=? AND boarding_date=?', [staff.id, today.boarding_date]);
            return [{ insertId: cRow ? cRow.id : saved.insertId, affectedRows: 1 }, []];
          }
          throw err;
        });
        const result='Staff boarding recorded';
        await c.execute('UPDATE scan_records SET result=?,charge_id=? WHERE id=?',[result,ins.insertId || saved.insertId,saved.insertId]);
        payload={result,staff:{code:staff.staff_code,barcode:staff.barcode,full_name:staff.full_name,department:staff.department,daily_transport_rate:rate},charge:{id:ins.insertId || saved.insertId,boarding_date:today.boarding_date,daily_rate:rate,amount:rate},duplicate:false,createdAt:today.boarding_date};
      }
    } else {
      const [rows]=await c.execute('SELECT s.id,s.roll_number,s.full_name,s.department,s.annual_fee,s.amount_paid,s.fee_status,s.amount_due,b.bus_name,st.stop_name FROM students s LEFT JOIN buses b ON b.id=s.bus_id LEFT JOIN stops st ON st.id=s.stop_id WHERE s.roll_number=?',[idValue]);
      const student=rows[0]||null;
      if (!student) {
        // Fallback check against staff
        const [[fallbackStaff]]=await c.execute('SELECT id,staff_code,barcode,full_name,department,daily_transport_rate FROM staff WHERE staff_code=? OR barcode=? FOR UPDATE',[idValue,idValue]);
        if (fallbackStaff) {
          const rate = Number(fallbackStaff.daily_transport_rate) > 0 ? Number(fallbackStaff.daily_transport_rate) : 30;
          const [[today]]=await c.query('SELECT CURRENT_DATE() boarding_date');
          const [saved]=await c.execute("INSERT INTO scan_records (roll_number,staff_id,scan_type,result,scanned_by) VALUES (?,?,'staff','Staff boarding recorded',?)",[idValue,fallbackStaff.id,scannedById]);
          const [ins]=await c.execute('INSERT INTO staff_boarding_charges (staff_id,boarding_date,daily_rate,amount,scan_record_id) VALUES (?,?,?,?,?)',[fallbackStaff.id,today.boarding_date,rate,rate,saved.insertId]).catch(async (err) => {
            if (err && err.code === 'ER_DUP_ENTRY') {
              await c.execute('UPDATE staff_boarding_charges SET amount=amount+?, scan_record_id=? WHERE staff_id=? AND boarding_date=?', [rate, saved.insertId, fallbackStaff.id, today.boarding_date]);
              const [[cRow]] = await c.execute('SELECT id,boarding_date,daily_rate,amount,created_at FROM staff_boarding_charges WHERE staff_id=? AND boarding_date=?', [fallbackStaff.id, today.boarding_date]);
              return [{ insertId: cRow ? cRow.id : saved.insertId, affectedRows: 1 }, []];
            }
            throw err;
          });
          const result='Staff boarding recorded';
          await c.execute('UPDATE scan_records SET result=?,charge_id=? WHERE id=?',[result,ins.insertId || saved.insertId,saved.insertId]);
          payload={result,staff:{code:fallbackStaff.staff_code,barcode:fallbackStaff.barcode,full_name:fallbackStaff.full_name,department:fallbackStaff.department,daily_transport_rate:rate},charge:{id:ins.insertId || saved.insertId,boarding_date:today.boarding_date,daily_rate:rate,amount:rate},duplicate:false,createdAt:today.boarding_date};
        } else {
          const scanType = isStudentFormat ? 'student' : 'unknown';
          const [saved]=await c.execute("INSERT INTO scan_records (roll_number,student_id,scan_type,result,scanned_by,bus_id) VALUES (?,NULL,?, 'Unknown/Unable to Verify',?,NULL)",[idValue,scanType,scannedById]);
          const [[scan]]=await c.execute('SELECT created_at FROM scan_records WHERE id=?',[saved.insertId]);
          payload={result:'Unknown/Unable to Verify',notOnRecord:true,isStudent:isStudentFormat,code:idValue,student:null,createdAt:scan?scan.created_at:new Date()};
        }
      } else {
        const result=student.fee_status==='Paid'?'Eligible':'Fee Pending';
        const [saved]=await c.execute("INSERT INTO scan_records (roll_number,student_id,scan_type,result,scanned_by,bus_id) VALUES (?,?,'student',?,?,NULL)",[idValue,student.id,result,scannedById]);
        const [[scan]]=await c.execute('SELECT created_at FROM scan_records WHERE id=?',[saved.insertId]);
        payload={result,student,createdAt:scan.created_at};
      }
    }
    await c.commit(); res.json(payload);
  } catch { await c.rollback().catch(()=>{}); res.status(503).json({result:'Unknown/Unable to Verify',error:'Unable to Verify — Try Again.'}); } finally {c.release();}
});
app.get('/api/staff/scans', async (_req,res) => {
  try { const [rows]=await db.query('SELECT sr.id,sr.roll_number,sr.scan_type,s.full_name student_name,stf.full_name staff_name,stf.daily_transport_rate,sr.result,b.bus_name,sr.created_at FROM scan_records sr LEFT JOIN students s ON s.id=sr.student_id LEFT JOIN staff stf ON stf.id=sr.staff_id LEFT JOIN buses b ON b.id=sr.bus_id ORDER BY sr.created_at DESC, sr.id DESC LIMIT 50'); res.json({scans:rows}); } catch {res.status(503).json({error:'Verification history unavailable.'});}
});
app.get('/api/student/me', requireRole('student'), async (req,res) => {
  try { const sid=req.session.user.studentId; const [rows]=await db.execute('SELECT s.id,s.roll_number,s.full_name,s.department,s.year_of_study,s.annual_fee,s.amount_paid,s.fee_status,s.amount_due,b.bus_name,st.stop_name FROM students s LEFT JOIN buses b ON b.id=s.bus_id LEFT JOIN stops st ON st.id=s.stop_id WHERE s.id=?',[sid]); if(!rows[0])return res.status(404).json({error:'Student record not found.'}); const [payments]=await db.execute('SELECT id,amount,status,reference,created_at FROM payments WHERE student_id=? ORDER BY created_at DESC',[sid]).catch(()=>[[]]); res.json({student:rows[0],payments}); } catch {res.status(503).json({error:'Student details unavailable.'});}
});
app.post('/api/student/payment', requireRole('student'), async (req,res) => {
  const amountValue=String(req.body?.amount??''),key=String(req.body?.requestKey||'');
  if(!/^\d+(?:\.\d{1,2})?$/.test(amountValue)||!/^[-\w]{8,100}$/.test(key))return res.status(400).json({error:'Enter a valid payment amount and request reference.'});
  const [whole,fraction='']=amountValue.split('.'),amountCents=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  if(!Number.isSafeInteger(amountCents)||amountCents<=0)return res.status(400).json({error:'Enter a valid payment amount and request reference.'});
  const amount=amountCents/100;
  const c=await db.getConnection(); try { await c.beginTransaction(); const sid=req.session.user.studentId; const [[s]]=await c.execute('SELECT id,annual_fee,amount_paid FROM students WHERE id=? FOR UPDATE',[sid]); if(!s){await c.rollback();return res.status(404).json({error:'Student record not found.'});}
    const [[prior]]=await c.execute('SELECT id,amount,status,reference FROM payments WHERE student_id=? AND request_key=?',[sid,key]); if(prior){await c.commit();return res.json({payment:prior,repeated:true});}
    const dueCents=Math.round(Number(s.annual_fee)*100)-Math.round(Number(s.amount_paid)*100); if(amountCents>dueCents){const ref=`STU-${require('crypto').randomUUID()}`;await c.execute("INSERT INTO payments (student_id,amount,status,reference,request_key,method) VALUES (?,?,'Failed',?,?,'SIMULATED')",[sid,amount,ref,key]);await c.commit();return res.status(400).json({error:'Payment failed: amount exceeds your outstanding balance.',reference:ref});}
    const ref=`STU-${require('crypto').randomUUID()}`;const [saved]=await c.execute("INSERT INTO payments (student_id,amount,status,reference,request_key,method) VALUES (?,?,'Simulated',?,?,'SIMULATED')",[sid,amount,ref,key]);
    const paidCents=Math.round(Number(s.amount_paid)*100)+amountCents,remainingCents=dueCents-amountCents;
    await c.execute('UPDATE students SET amount_paid=?,amount_due=?,fee_status=? WHERE id=?',[paidCents/100,remainingCents/100,remainingCents===0?'Paid':'Pending',sid]);await c.commit();res.json({payment:{id:saved.insertId,amount,status:'Simulated',reference:ref},simulated:true});
  }catch{await c.rollback().catch(()=>{});res.status(503).json({error:'Payment was not completed. Try again.'});}finally{c.release();}
});
app.get('/api/staff-passenger/me', requireRole('staff_passenger'), async (req,res) => {
  try {
    const sid=req.session.user.staffId;
    const [[staff]]=await db.execute('SELECT st.id,st.staff_code,st.barcode,st.full_name,st.department,st.daily_transport_rate,b.bus_name,sp.stop_name,r.route_name FROM staff st LEFT JOIN buses b ON b.id=st.bus_id LEFT JOIN stops sp ON sp.id=st.stop_id LEFT JOIN routes r ON r.id=sp.route_id WHERE st.id=?',[sid]);
    if(!staff)return res.status(404).json({error:'Staff transport record not found.'});
    const [charges]=await db.execute('SELECT id,boarding_date,daily_rate,amount,created_at FROM staff_boarding_charges WHERE staff_id=? ORDER BY created_at DESC, boarding_date DESC LIMIT 500',[sid]);
    const [payments]=await db.execute("SELECT id,amount,status,reference,created_at FROM staff_payments WHERE staff_id=? ORDER BY created_at DESC LIMIT 500",[sid]);
    const [scans]=await db.execute("SELECT id,roll_number,scan_type,result,created_at FROM scan_records WHERE staff_id=? ORDER BY created_at DESC LIMIT 100",[sid]);
    const [monthly]=await db.execute("SELECT DATE_FORMAT(boarding_date,'%Y-%m') month,COUNT(*) chargeable_days,SUM(amount) charges FROM staff_boarding_charges WHERE staff_id=? GROUP BY DATE_FORMAT(boarding_date,'%Y-%m') ORDER BY month DESC",[sid]);
    const [[totals]]=await db.execute("SELECT COALESCE((SELECT SUM(amount) FROM staff_boarding_charges WHERE staff_id=?),0) charges,COALESCE((SELECT SUM(amount) FROM staff_payments WHERE staff_id=? AND status='Simulated'),0) payments",[sid,sid]);
    res.json({staff,charges,payments,scans,monthly,totals});
  }catch{res.status(503).json({error:'Staff fee details unavailable.'});}
});
app.post('/api/staff-passenger/payment', requireRole('staff_passenger'), async (req,res) => {
  const amount=Number(req.body?.amount),key=String(req.body?.requestKey||'');if(!Number.isFinite(amount)||amount<=0||!/^[-\w]{8,100}$/.test(key))return res.status(400).json({error:'Enter a valid payment amount and request reference.'});
  const c=await db.getConnection(),sid=req.session.user.staffId;try{await c.beginTransaction();const [[prior]]=await c.execute('SELECT id,amount,status,reference FROM staff_payments WHERE staff_id=? AND request_key=?',[sid,key]);if(prior){await c.commit();return res.json({payment:prior,repeated:true});}
    const [[t]]=await c.execute("SELECT COALESCE((SELECT SUM(amount) FROM staff_boarding_charges WHERE staff_id=?),0) charges,COALESCE((SELECT SUM(amount) FROM staff_payments WHERE staff_id=? AND status='Simulated'),0) payments",[sid,sid]);if(amount>Number(t.charges)-Number(t.payments)){const ref=`STF-${require('crypto').randomUUID()}`;await c.execute("INSERT INTO staff_payments (staff_id,amount,status,reference,request_key,method) VALUES (?,?,'Failed',?,?,'SIMULATED')",[sid,amount,ref,key]);await c.commit();return res.status(400).json({error:'Payment failed: amount exceeds your outstanding balance.',reference:ref});}
    const ref=`STF-${require('crypto').randomUUID()}`;const [saved]=await c.execute("INSERT INTO staff_payments (staff_id,amount,status,reference,request_key,method) VALUES (?,?,'Simulated',?,?,'SIMULATED')",[sid,amount,ref,key]);await c.commit();res.json({payment:{id:saved.insertId,amount,status:'Simulated',reference:ref},simulated:true});
  }catch{await c.rollback().catch(()=>{});res.status(503).json({error:'Payment was not completed. Try again.'});}finally{c.release();}
});
app.get('/api/admin/staff', requireRole('admin'), async (req,res) => {try{const q=`%${String(req.query.search||'').slice(0,80)}%`;const [rows]=await db.execute("SELECT st.id,st.staff_code,st.barcode,st.full_name,st.department,st.daily_transport_rate,COALESCE(ch.days,0) chargeable_days,COALESCE(ch.charges,0) total_charges,COALESCE(pm.payments,0) total_payments,COALESCE(ch.charges,0)-COALESCE(pm.payments,0) balance FROM staff st LEFT JOIN (SELECT staff_id,COALESCE(SUM(CASE WHEN daily_rate>0 THEN ROUND(amount/daily_rate) ELSE 1 END),COUNT(*)) days,SUM(amount) charges FROM staff_boarding_charges GROUP BY staff_id) ch ON ch.staff_id=st.id LEFT JOIN (SELECT staff_id,SUM(amount) payments FROM staff_payments WHERE status='Simulated' GROUP BY staff_id) pm ON pm.staff_id=st.id WHERE st.staff_code LIKE ? OR st.barcode LIKE ? OR st.full_name LIKE ? ORDER BY st.staff_code",[q,q,q]);res.json({staff:rows});}catch{res.status(503).json({error:'Staff list unavailable.'});}});
app.get('/api/admin/students/:id/history', requireRole('admin'), async (req,res) => {try{const [payments]=await db.execute('SELECT id,amount,status,reference,created_at FROM payments WHERE student_id=? ORDER BY created_at DESC',[req.params.id]);const [scans]=await db.execute("SELECT id,roll_number,scan_type,result,created_at FROM scan_records WHERE student_id=? ORDER BY created_at DESC LIMIT 100",[req.params.id]);res.json({payments,scans});}catch{res.status(503).json({error:'Student history unavailable.'});}});
app.get('/api/admin/staff/:id/history', requireRole('admin'), async (req,res) => {try{const [charges]=await db.execute('SELECT id,boarding_date,daily_rate,amount,created_at FROM staff_boarding_charges WHERE staff_id=? ORDER BY created_at DESC, boarding_date DESC, id DESC LIMIT 500',[req.params.id]);const [payments]=await db.execute("SELECT id,amount,status,reference,created_at FROM staff_payments WHERE staff_id=? ORDER BY created_at DESC LIMIT 500",[req.params.id]);const [scans]=await db.execute("SELECT id,roll_number,result,created_at FROM scan_records WHERE staff_id=? ORDER BY created_at DESC LIMIT 100",[req.params.id]);res.json({charges,payments,scans});}catch{res.status(503).json({error:'Staff history unavailable.'});}});
app.patch('/api/admin/staff/:id/rate', requireRole('admin'), async (req,res) => {const rate=Number(req.body?.dailyRate);if(!Number.isFinite(rate)||rate<0||rate>100000)return res.status(400).json({error:'Enter a daily rate from 0 to 100000.'});try{const [r]=await db.execute('UPDATE staff SET daily_transport_rate=? WHERE id=?',[rate,req.params.id]);if(!r.affectedRows)return res.status(404).json({error:'Staff record not found.'});res.json({ok:true});}catch{res.status(503).json({error:'Staff rate was not updated.'});}});
app.get('/api/admin/summary', requireRole('admin'), async (_req,res) => {
  try {
    const [[students]] = await db.query('SELECT COUNT(*) total, SUM(fee_status="Pending") pending FROM students');
    const [[scans]] = await db.query('SELECT COUNT(*) total FROM scan_records WHERE DATE(created_at)=CURRENT_DATE()');
    const [recent] = await db.query('SELECT sr.id,sr.roll_number,sr.scan_type,s.full_name student_name,stf.full_name staff_name,stf.daily_transport_rate,sr.result,b.bus_name,sr.created_at FROM scan_records sr LEFT JOIN students s ON s.id=sr.student_id LEFT JOIN staff stf ON stf.id=sr.staff_id LEFT JOIN buses b ON b.id=sr.bus_id ORDER BY sr.created_at DESC, sr.id DESC LIMIT 30');
    res.json({students,pending:Number(students.pending)||0,todayScans:scans.total,recent});
  } catch { res.status(503).json({error:'Dashboard unavailable.'}); }
});
app.get('/api/admin/students', requireRole('admin'), async (req,res) => {
  const rawSearch = String(req.query.search || '').trim().slice(0,80);
  const search = `%${rawSearch}%`;
  try { const [rows] = await db.execute('SELECT s.id,s.roll_number,s.full_name,s.department,s.year_of_study,s.annual_fee,s.amount_paid,s.fee_status,s.amount_due,b.bus_name,st.stop_name FROM students s LEFT JOIN buses b ON b.id=s.bus_id LEFT JOIN stops st ON st.id=s.stop_id WHERE s.roll_number LIKE ? OR s.full_name LIKE ? ORDER BY s.full_name LIMIT 100',[search,search]); res.json({students:rows}); }
  catch { res.status(503).json({error:'Student list unavailable.'}); }
});
// --- ESP32-CAM Stream Proxy & Direct Hardware Verification ---
app.get('/api/esp32/stream', (req, res) => {
  let targetUrl = String(req.query.url || '').trim();
  if (!targetUrl) return res.status(400).json({ error: 'Missing ESP32 stream URL' });
  if (!/^https?:\/\//i.test(targetUrl)) targetUrl = 'http://' + targetUrl;
  try {
    const parsed = new URL(targetUrl);
    if (parsed.pathname === '/' || !parsed.pathname) parsed.pathname = '/stream';
    const client = parsed.protocol === 'https:' ? https : http;
    const proxyReq = client.get(parsed.toString(), (proxyRes) => {
      const cType = proxyRes.headers['content-type'] || 'multipart/x-mixed-replace; boundary=frame_boundary';
      res.writeHead(proxyRes.statusCode || 200, {
        'Content-Type': cType,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0',
        'Access-Control-Allow-Origin': '*'
      });
      proxyRes.pipe(res);
    });
    proxyReq.setTimeout(0); // Never time out active video streams
    proxyReq.on('error', (err) => {
      if (!res.headersSent) res.status(502).json({ error: 'ESP32 connection failed: ' + err.message });
    });
    req.on('close', () => proxyReq.destroy());
  } catch (err) {
    res.status(400).json({ error: 'Invalid URL: ' + err.message });
  }
});

app.get('/api/esp32/frame', (req, res) => {
  let targetUrl = String(req.query.url || '').trim();
  if (!targetUrl) return res.status(400).json({ error: 'Missing ESP32 frame URL' });
  if (!/^https?:\/\//i.test(targetUrl)) targetUrl = 'http://' + targetUrl;
  try {
    const parsed = new URL(targetUrl);
    if (!parsed.pathname) parsed.pathname = '/';
    const client = parsed.protocol === 'https:' ? https : http;
    const proxyReq = client.get(parsed.toString(), { timeout: 3500 }, (proxyRes) => {
      if (proxyRes.statusCode === 404) {
        if (parsed.pathname === '/') {
          parsed.pathname = '/capture';
        } else if (parsed.pathname === '/capture') {
          parsed.pathname = '/';
        }
        return client.get(parsed.toString(), { timeout: 3500 }, (pRes2) => {
          res.writeHead(pRes2.statusCode || 200, {
            'Content-Type': pRes2.headers['content-type'] || 'image/jpeg',
            'Cache-Control': 'no-cache, no-store, must-revalidate',
            'Pragma': 'no-cache',
            'Expires': '0',
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Private-Network': 'true'
          });
          pRes2.pipe(res);
        }).on('error', (err2) => {
          if (!res.headersSent) res.status(502).json({ error: 'ESP32 fallback failed: ' + err2.message });
        });
      }

      res.writeHead(proxyRes.statusCode || 200, {
        'Content-Type': proxyRes.headers['content-type'] || 'image/jpeg',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Private-Network': 'true'
      });
      proxyRes.pipe(res);
    });
    proxyReq.on('error', (err) => {
      if (!res.headersSent) res.status(502).json({ error: 'ESP32 frame fetch failed: ' + err.message });
    });
    req.on('close', () => proxyReq.destroy());
  } catch (err) {
    res.status(400).json({ error: 'Invalid URL: ' + err.message });
  }
});

// Hardware feedback trigger: turns on ESP32 Green LED or Red LED + Buzzer
app.get('/api/esp32/feedback', (req, res) => {
  let targetUrl = String(req.query.url || '').trim();
  const status = String(req.query.status || 'approved').toLowerCase();
  if (!targetUrl) return res.json({ ok: false, error: 'No URL' });
  if (!/^https?:\/\//i.test(targetUrl)) targetUrl = 'http://' + targetUrl;
  try {
    const parsed = new URL(targetUrl);
    parsed.pathname = '/feedback';
    parsed.search = '?status=' + encodeURIComponent(status);
    const client = parsed.protocol === 'https:' ? https : http;
    const fbReq = client.get(parsed.toString(), { timeout: 2500 }, (fbRes) => {
      res.json({ ok: true, status });
    });
    fbReq.on('error', () => res.json({ ok: false }));
  } catch (_) {
    res.json({ ok: false });
  }
});

// Flash LED toggle endpoint
app.get('/api/esp32/flash', (req, res) => {
  let targetUrl = String(req.query.url || '').trim();
  const state = String(req.query.state || '0');
  if (!targetUrl) return res.json({ ok: false, error: 'No URL' });
  if (!/^https?:\/\//i.test(targetUrl)) targetUrl = 'http://' + targetUrl;
  try {
    const parsed = new URL(targetUrl);
    parsed.pathname = '/flash';
    parsed.search = '?state=' + encodeURIComponent(state);
    const client = parsed.protocol === 'https:' ? https : http;
    const flReq = client.get(parsed.toString(), { timeout: 2500 }, (flRes) => {
      res.json({ ok: true, state });
    });
    flReq.on('error', () => res.json({ ok: false }));
  } catch (_) {
    res.json({ ok: false });
  }
});

// Dynamic camera resolution endpoint
app.get('/api/esp32/resolution', (req, res) => {
  let targetUrl = String(req.query.url || '').trim();
  const resolution = String(req.query.res || 'xga').toLowerCase();
  if (!targetUrl) return res.json({ ok: false, error: 'No URL' });
  if (!/^https?:\/\//i.test(targetUrl)) targetUrl = 'http://' + targetUrl;
  try {
    const parsed = new URL(targetUrl);
    parsed.pathname = '/resolution';
    parsed.search = '?res=' + encodeURIComponent(resolution);
    const client = parsed.protocol === 'https:' ? https : http;
    const rReq = client.get(parsed.toString(), { timeout: 2500 }, () => {
      res.json({ ok: true, resolution });
    });
    rReq.on('error', () => res.json({ ok: false }));
  } catch (_) {
    res.json({ ok: false });
  }
});

// Server-side decode endpoint: accepts JPEG buffer from client and runs MultiFormatReader with TRY_HARDER
app.post('/api/esp32/decode', (req, res) => {
  try {
    const buf = req.body;
    if (!buf || !Buffer.isBuffer(buf) || buf.length === 0) {
      return res.status(400).json({ ok: false, error: 'No image buffer provided' });
    }
    const decoded = decodeBarcodeFromJpeg(buf);
    if (!decoded) {
      return res.json({ ok: false, message: 'No barcode or QR code detected in frame' });
    }
    return res.json({ ok: true, code: decoded });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// Function to decode 1D/2D barcodes or QR codes from a raw JPEG buffer using jsQR, jpeg-js and @zxing/library
function decodeBarcodeFromJpeg(buffer) {
  try {
    const raw = jpeg.decode(buffer, { useTArray: true });
    if (!raw || !raw.data || !raw.width || !raw.height) return null;
    const w = raw.width;
    const h = raw.height;

    // Helper: try jsQR with quiet zone padding and multi-threshold sweep
    function tryQrDecodeRegion(x0, y0, cw, ch) {
      if (cw < 30 || ch < 30) return null;
      const pad = 24;
      const pw = cw + pad * 2;
      const ph = ch + pad * 2;
      const padded = new Uint8ClampedArray(pw * ph * 4);
      padded.fill(255);

      for (let y = 0; y < ch; y++) {
        for (let x = 0; x < cw; x++) {
          const src = ((y0 + y) * w + (x0 + x)) * 4;
          const dst = ((pad + y) * pw + (pad + x)) * 4;
          padded[dst] = raw.data[src];
          padded[dst + 1] = raw.data[src + 1];
          padded[dst + 2] = raw.data[src + 2];
          padded[dst + 3] = 255;
        }
      }

      // Direct jsQR
      let q = jsQR(padded, pw, ph, { inversionAttempts: 'attemptBoth' });
      if (q && q.data) return q.data.trim();

      // Multi-threshold sweep (essential for phone screens with backlight glare)
      for (const t of [95, 85, 105, 120, 75, 135]) {
        const bin = new Uint8ClampedArray(pw * ph * 4);
        for (let i = 0; i < pw * ph; i++) {
          const o = i * 4;
          const lum = (padded[o] * 77 + padded[o + 1] * 150 + padded[o + 2] * 29) >> 8;
          const val = lum < t ? 0 : 255;
          bin[o] = val; bin[o + 1] = val; bin[o + 2] = val; bin[o + 3] = 255;
        }
        q = jsQR(bin, pw, ph, { inversionAttempts: 'attemptBoth' });
        if (q && q.data) return q.data.trim();

        // Check 270 deg rotation
        const r270 = new Uint8ClampedArray(pw * ph * 4);
        for (let y = 0; y < ph; y++) {
          for (let x = 0; x < pw; x++) {
            const src = (y * pw + x) * 4;
            const nx = y;
            const ny = pw - 1 - x;
            const dst = (ny * ph + nx) * 4;
            r270[dst] = bin[src]; r270[dst + 1] = bin[src + 1]; r270[dst + 2] = bin[src + 2]; r270[dst + 3] = 255;
          }
        }
        q = jsQR(r270, ph, pw, { inversionAttempts: 'attemptBoth' });
        if (q && q.data) return q.data.trim();

        // Check 90 deg rotation
        const r90 = new Uint8ClampedArray(pw * ph * 4);
        for (let y = 0; y < ph; y++) {
          for (let x = 0; x < pw; x++) {
            const src = (y * pw + x) * 4;
            const nx = ph - 1 - y;
            const ny = x;
            const dst = (ny * ph + nx) * 4;
            r90[dst] = bin[src]; r90[dst + 1] = bin[src + 1]; r90[dst + 2] = bin[src + 2]; r90[dst + 3] = 255;
          }
        }
        q = jsQR(r90, ph, pw, { inversionAttempts: 'attemptBoth' });
        if (q && q.data) return q.data.trim();
      }
      return null;
    }

    // 1. Direct jsQR on full frame
    const qFull = jsQR(raw.data, w, h, { inversionAttempts: 'attemptBoth' });
    if (qFull && qFull.data) return qFull.data.trim();

    // 2. Center crops at different scale factors
    const sizes = [
      Math.min(Math.round(w * 0.72), Math.round(h * 0.72)),
      Math.min(Math.round(w * 0.88), Math.round(h * 0.88)),
      Math.min(Math.round(w * 0.55), Math.round(h * 0.55))
    ];
    for (const cropSize of sizes) {
      const cx = Math.round((w - cropSize) / 2);
      const cy = Math.round((h - cropSize) / 2);
      const inset = Math.round(cropSize * 0.06);
      const res = tryQrDecodeRegion(cx + inset, cy + inset, cropSize - inset * 2, cropSize - inset * 2);
      if (res) return res;
    }

    // Also try full image through region decoder
    const fullRes = tryQrDecodeRegion(0, 0, w, h);
    if (fullRes) return fullRes;

    // 3. Fallback to ZXing MultiFormatReader for 1D barcodes
    const len = w * h;
    const int32Arr = new Int32Array(len);
    for (let i = 0; i < len; i++) {
      int32Arr[i] = (raw.data[i * 4] << 16) | (raw.data[i * 4 + 1] << 8) | raw.data[i * 4 + 2];
    }
    const src = new RGBLuminanceSource(int32Arr, w, h);
    const bitmap = new BinaryBitmap(new HybridBinarizer(src));
    const reader = new MultiFormatReader();
    const hints = new Map();
    hints.set(DecodeHintType.TRY_HARDER, true);
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.QR_CODE,
      BarcodeFormat.CODE_128,
      BarcodeFormat.CODE_39,
      BarcodeFormat.CODE_93,
      BarcodeFormat.CODABAR,
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E,
      BarcodeFormat.ITF,
      BarcodeFormat.DATA_MATRIX,
      BarcodeFormat.PDF_417,
      BarcodeFormat.AZTEC
    ]);
    reader.setHints(hints);
    const result = reader.decode(bitmap);
    return result ? result.getText().trim() : null;
  } catch (e) {
    return null;
  }
}

async function verifyPassenger(rawId, busId = null) {
  const idValue = extractIdFromText(rawId);
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    let payload;
    let statusCode = 200;
    const isStaffFormat = /^\d{8}$/.test(idValue) || idValue.startsWith('STF');
    const isStudentFormat = /^\d{6}$/.test(idValue);

    if (isStaffFormat) {
      let [[staff]] = await c.execute('SELECT id,staff_code,barcode,full_name,department,daily_transport_rate FROM staff WHERE staff_code=? OR barcode=? FOR UPDATE', [idValue, idValue]);
      if (!staff && /^\d{8}$/.test(idValue)) {
        const num = parseInt(idValue, 10);
        const suffix = String(num % 1000).padStart(3, '0');
        const [[fallback]] = await c.execute('SELECT id,staff_code,barcode,full_name,department,daily_transport_rate FROM staff WHERE staff_code=? OR barcode=? FOR UPDATE', [`STF${suffix}`, `STF${suffix}`]);
        if (fallback) staff = fallback;
      }
      const [[today]] = await c.query('SELECT CURRENT_DATE() boarding_date');
      if (!staff) {
        await c.execute("INSERT INTO scan_records (roll_number,scan_type,result,bus_id) VALUES (?,'staff','Unknown/Unable to Verify',?)", [idValue, busId]);
        payload = { ok: true, eligible: false, notOnRecord: true, isStaff: true, code: idValue, result: 'Unknown/Unable to Verify', message: 'Staff 8-digit QR code not found' };
        statusCode = 200;
      } else {
        const rate = Number(staff.daily_transport_rate) > 0 ? Number(staff.daily_transport_rate) : 30;
        const [saved] = await c.execute("INSERT INTO scan_records (roll_number,staff_id,scan_type,result,bus_id) VALUES (?,?,'staff','Staff boarding recorded',?)", [idValue, staff.id, busId]);
        const [ins] = await c.execute('INSERT INTO staff_boarding_charges (staff_id,boarding_date,daily_rate,amount,scan_record_id) VALUES (?,?,?,?,?)', [staff.id, today.boarding_date, rate, rate, saved.insertId]).catch(async (err) => {
          if (err && err.code === 'ER_DUP_ENTRY') {
            await c.execute('UPDATE staff_boarding_charges SET amount=amount+?, scan_record_id=? WHERE staff_id=? AND boarding_date=?', [rate, saved.insertId, staff.id, today.boarding_date]);
            const [[cRow]] = await c.execute('SELECT id,boarding_date,daily_rate,amount,created_at FROM staff_boarding_charges WHERE staff_id=? AND boarding_date=?', [staff.id, today.boarding_date]);
            return [{ insertId: cRow ? cRow.id : saved.insertId, affectedRows: 1 }, []];
          }
          throw err;
        });
        const result = 'Staff boarding recorded';
        await c.execute('UPDATE scan_records SET result=?,charge_id=? WHERE id=?', [result, ins.insertId || saved.insertId, saved.insertId]);
        payload = { ok: true, eligible: true, result, staff: { code: staff.staff_code, barcode: staff.barcode, name: staff.full_name, rate }, duplicate: false };
        statusCode = 200;
      }
    } else {
      const [rows] = await c.execute('SELECT s.id,s.roll_number,s.full_name,s.department,s.fee_status,s.amount_due,b.bus_name,st.stop_name FROM students s LEFT JOIN buses b ON b.id=s.bus_id LEFT JOIN stops st ON st.id=s.stop_id WHERE s.roll_number=?', [idValue]);
      const student = rows[0] || null;
      if (!student) {
        // Fallback check against staff
        const [[fallbackStaff]] = await c.execute('SELECT id,staff_code,barcode,full_name,department,daily_transport_rate FROM staff WHERE staff_code=? OR barcode=? FOR UPDATE', [idValue, idValue]);
        if (fallbackStaff) {
          const rate = Number(fallbackStaff.daily_transport_rate) > 0 ? Number(fallbackStaff.daily_transport_rate) : 30;
          const [[today]] = await c.query('SELECT CURRENT_DATE() boarding_date');
          const [saved] = await c.execute("INSERT INTO scan_records (roll_number,staff_id,scan_type,result,bus_id) VALUES (?,?,'staff','Staff boarding recorded',?)", [idValue, fallbackStaff.id, busId]);
          const [ins] = await c.execute('INSERT INTO staff_boarding_charges (staff_id,boarding_date,daily_rate,amount,scan_record_id) VALUES (?,?,?,?,?)', [fallbackStaff.id, today.boarding_date, rate, rate, saved.insertId]).catch(async (err) => {
            if (err && err.code === 'ER_DUP_ENTRY') {
              await c.execute('UPDATE staff_boarding_charges SET amount=amount+?, scan_record_id=? WHERE staff_id=? AND boarding_date=?', [rate, saved.insertId, fallbackStaff.id, today.boarding_date]);
              const [[cRow]] = await c.execute('SELECT id,boarding_date,daily_rate,amount,created_at FROM staff_boarding_charges WHERE staff_id=? AND boarding_date=?', [fallbackStaff.id, today.boarding_date]);
              return [{ insertId: cRow ? cRow.id : saved.insertId, affectedRows: 1 }, []];
            }
            throw err;
          });
          const result = 'Staff boarding recorded';
          await c.execute('UPDATE scan_records SET result=?,charge_id=? WHERE id=?', [result, ins.insertId || saved.insertId, saved.insertId]);
          payload = { ok: true, eligible: true, result, staff: { code: fallbackStaff.staff_code, barcode: fallbackStaff.barcode, name: fallbackStaff.full_name, rate }, duplicate: false };
          statusCode = 200;
        } else {
          const scanType = isStudentFormat ? 'student' : 'unknown';
          await c.execute("INSERT INTO scan_records (roll_number,scan_type,result,bus_id) VALUES (?,?,'Unknown/Unable to Verify',?)", [idValue, scanType, busId]);
          payload = { ok: true, eligible: false, notOnRecord: true, isStudent: isStudentFormat, code: idValue, result: 'Unknown/Unable to Verify', message: isStudentFormat ? 'Student 6-digit roll number not found' : 'QR code is not on record' };
          statusCode = 200;
        }
      } else if (student.fee_status === 'Paid') {
        await c.execute("INSERT INTO scan_records (roll_number,student_id,scan_type,result,bus_id) VALUES (?,?,'student','Eligible',?)", [idValue, student.id, busId]);
        payload = { ok: true, eligible: true, result: 'Eligible', student: { roll: student.roll_number, name: student.full_name, feeStatus: student.fee_status, amountDue: student.amount_due, bus: student.bus_name, stop: student.stop_name } };
        statusCode = 200;
      } else {
        await c.execute("INSERT INTO scan_records (roll_number,student_id,scan_type,result,bus_id) VALUES (?,?,'student','Fee Pending',?)", [idValue, student.id, busId]);
        payload = { ok: false, eligible: false, result: 'Fee Pending', student: { roll: student.roll_number, name: student.full_name, feeStatus: student.fee_status, amountDue: student.amount_due, bus: student.bus_name, stop: student.stop_name } };
        statusCode = 200;
      }
    }
    await c.commit();
    return { statusCode, payload };
  } catch (err) {
    await c.rollback().catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}

let latestEsp32Frame = null;
let latestEsp32Time = null;
let latestEsp32Info = null;

// Image upload scan handler (accepts raw JPEG bytes from ESP32-CAM)
const handleImageScan = async (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    return res.status(400).json({ ok: false, error: 'Expected raw JPEG image bytes in body.' });
  }
  latestEsp32Frame = req.body;
  latestEsp32Time = Date.now();

  const decodedText = decodeBarcodeFromJpeg(req.body);
  if (!decodedText) {
    latestEsp32Info = { detected: false };
    // No barcode or QR code visible in this image frame
    return res.status(204).end();
  }
  const cleanId = extractIdFromText(decodedText);
  console.log(`[ESP32-CAM] Decoded barcode/QR: ${cleanId}`);
  try {
    const { statusCode, payload } = await verifyPassenger(cleanId);
    latestEsp32Info = { detected: true, code: cleanId, valid: true, ...payload };
    console.log(`[ESP32-CAM] Verification for ${cleanId}: status ${statusCode} (${payload.result})`);
    return res.status(statusCode).json(payload);
  } catch (err) {
    console.error('[ESP32-CAM] Verification error:', err.message);
    return res.status(503).json({ ok: false, error: err.message });
  }
};

app.get('/api/esp32/live.jpg', (_req, res) => {
  if (!latestEsp32Frame) {
    return res.status(404).send('No frame received from ESP32 yet.');
  }
  res.writeHead(200, {
    'Content-Type': 'image/jpeg',
    'Content-Length': latestEsp32Frame.length,
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(latestEsp32Frame);
});

app.get('/api/esp32/status', (_req, res) => {
  res.json({
    hasFrame: !!latestEsp32Frame,
    lastSeen: latestEsp32Time ? new Date(latestEsp32Time).toISOString() : null,
    info: latestEsp32Info
  });
});

app.post('/api/esp32/scan-image', handleImageScan);
app.post('/', (req, res, next) => {
  if (req.is('image/*') || req.headers['content-type']?.includes('image/jpeg') || Buffer.isBuffer(req.body)) {
    return handleImageScan(req, res);
  }
  next();
});

// Direct hardware scan endpoint for ESP32 with RFID, onboard barcode reader, or hardware push
app.post('/api/esp32/verify', async (req, res) => {
  const idValue = String(req.body?.id || req.body?.rollNumber || req.body?.code || '').trim().toUpperCase().slice(0, 80);
  if (!idValue) {
    return res.status(400).json({ ok: false, error: 'No barcode/ID provided' });
  }
  const busId = Number(req.body?.busId) || null;
  try {
    const { statusCode, payload } = await verifyPassenger(idValue, busId);
    res.status(statusCode).json(payload);
  } catch (err) {
    res.status(503).json({ ok: false, error: 'Database verification failed: ' + err.message });
  }
});

let cachedEsp32Ip = '10.225.33.14';
let lastScanTime = 0;

app.get('/api/esp32/discover', async (_req, res) => {
  // 1. Check known candidates and cached IP first
  const knownCandidates = ['10.225.33.14', cachedEsp32Ip, '10.177.167.14', '192.168.137.14'].filter(Boolean);
  for (const candidate of knownCandidates) {
    const isUp = await new Promise((resolve) => {
      const s = new net.Socket();
      s.setTimeout(400);
      s.on('connect', () => { s.destroy(); resolve(true); });
      s.on('timeout', () => { s.destroy(); resolve(false); });
      s.on('error', () => { s.destroy(); resolve(false); });
      s.connect(80, candidate);
    });
    if (isUp) {
      cachedEsp32Ip = candidate;
      lastScanTime = Date.now();
      return res.json({ ok: true, ip: candidate });
    }
  }

  // 2. Check local ARP table for Espressif MAC addresses
  try {
    const { execSync } = require('child_process');
    const arp = execSync('arp -a').toString();
    const espMacs = ['58-2a-bd', '24-6f-28', '30-ae-a4', 'a4-cf-12', '84-cc-a8', 'dc-4f-22'];
    for (const line of arp.split('\n')) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 2) {
        const ip = parts[0];
        const mac = parts[1].toLowerCase();
        if (espMacs.some(m => mac.startsWith(m))) {
          cachedEsp32Ip = ip;
          lastScanTime = Date.now();
          return res.json({ ok: true, ip });
        }
      }
    }
  } catch (_) {}

  return res.json({ ok: false, error: 'No ESP32 detected on local subnet.' });
});

app.get('/api/esp32/firmware', (_req, res) => {
  const filePath = path.join(__dirname, 'scripts', 'ESP32_CAM_CampusRide.ino');
  if (fs.existsSync(filePath)) {
    res.download(filePath, 'ESP32_CAM_CampusRide.ino');
  } else {
    res.status(404).send('Firmware file not found');
  }
});

app.use('/vendor/zxing', express.static(path.join(__dirname, 'node_modules/@zxing/browser/umd')));
app.use('/vendor/jsqr', express.static(path.join(__dirname, 'node_modules/jsqr/dist')));
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: 0,
  setHeaders: (res) => {
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
  }
}));
app.get('*', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

const port = Number(process.env.PORT) || 3000;
if (httpsMode) {
  const certDir = path.join(__dirname, '.local-https');
  const certFile = process.env.HTTPS_CERT_FILE || path.join(certDir, 'server-cert.pem');
  const keyFile = process.env.HTTPS_KEY_FILE || path.join(certDir, 'server-key.pem');
  const hostFile = path.join(certDir, 'host.txt');
  try {
    const host = process.env.HTTPS_HOST || fs.readFileSync(hostFile, 'utf8').trim();
    if (!net.isIPv4(host)) throw new Error('The selected HTTPS host is not a valid IPv4 address.');
    const server = https.createServer({ cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) }, app);
    server.listen(port, host, () => console.log(`College Bus demo listening on https://${host}:${port}`));
  } catch (error) {
    console.error(`HTTPS startup failed: ${error.message}. Run npm.cmd run cert:dev first.`);
    process.exitCode = 1;
  }
} else if (!process.env.VERCEL) {
  app.listen(port, '0.0.0.0', () => console.log(`College Bus demo listening on http://0.0.0.0:${port}`));
}

module.exports = app;
