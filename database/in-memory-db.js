const fs = require('fs');
const path = require('path');
const os = require('os');

const STATE_FILE = path.join(os.tmpdir(), 'college-bus-state.json');

function loadInitialData() {
  if (STATE_FILE && fs.existsSync(STATE_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    } catch (_) {}
  }
  try {
    const seedFile = path.join(__dirname, 'seed-data.json');
    if (fs.existsSync(seedFile)) {
      return JSON.parse(fs.readFileSync(seedFile, 'utf8'));
    }
  } catch (e) {
    console.warn('Could not load seed-data.json:', e.message);
  }
  return null;
}

let seedData = loadInitialData();

// Fallback minimal seed if file is missing
if (!seedData) {
  seedData = {
    users: [
      { id: 1, username: 'admin', password_hash: '$2a$10$CHBiZNx2WS5DDAR8AP4TcOB2HgCySTvwlQxXR5JQP4wn7gHabs9Bu', role: 'admin', student_id: null, staff_id: null },
      { id: 2, username: 'staff', password_hash: '$2a$10$pnGFqF/FWmE8KSlDWz5pAOubzPevMXPvd4lTMnO1Od4/XLo3pI.NW', role: 'bus_staff', student_id: null, staff_id: null },
      { id: 3, username: 'student-paid', password_hash: '$2a$10$jjInopF/PIPCxF3ijmPGh.7xKbwWbYHckZFtGsFXvFp9GkPfjApD.', role: 'student', student_id: 1, staff_id: null },
      { id: 4, username: 'student-pending', password_hash: '$2a$10$RCegRgf5NHcRZtJ.73nj.emCZVFfXks8YxcZ3fsGP/qJaHDXItAfu', role: 'student', student_id: 2, staff_id: null }
    ],
    students: [
      { id: 1, roll_number: '680377', full_name: 'Aarav Demo', department: 'CSE', year_of_study: 2, bus_id: 1, stop_id: 1, fee_status: 'Paid', amount_due: 0, annual_fee: 12000, amount_paid: 12000 },
      { id: 2, roll_number: '680378', full_name: 'Mira Sample', department: 'ECE', year_of_study: 3, bus_id: 1, stop_id: 1, fee_status: 'Pending', amount_due: 6000, annual_fee: 12000, amount_paid: 6000 }
    ],
    staff: [
      { id: 1, staff_code: 'STF001', barcode: '80000001', full_name: 'Meena Demo', department: 'CSE', daily_transport_rate: 30 }
    ],
    routes: [{ id: 1, route_name: 'North Campus' }],
    buses: [{ id: 1, bus_name: 'Demo Bus 1', registration_no: 'DEMO-001' }],
    stops: [{ id: 1, route_id: 1, stop_name: 'Library Gate' }],
    announcements: [
      { id: 1, title: 'CampusRide Active', message: 'College bus boarding gate active across all campus routes.', is_published: 1, audience: 'everyone', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 8640000000).toISOString() }
    ],
    payments: [],
    scan_records: []
  };
}

class InMemoryDB {
  constructor() {
    this.isMock = true;
    this.data = JSON.parse(JSON.stringify(seedData));
    if (!this.data.announcements || !this.data.announcements.length) {
      this.data.announcements = [
        { id: 1, title: 'Campus Transit Schedule Active', message: 'All morning college bus routes depart on regular schedule across all campus routes.', is_published: 1, audience: 'everyone', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 8640000000).toISOString() },
        { id: 2, title: 'Semester Bus Pass Renewal Open', message: 'Annual bus fee balances can be paid through the student portal. Simulated payments update eligibility instantly.', is_published: 1, audience: 'students', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 8640000000).toISOString() },
        { id: 3, title: 'Staff Transit Daily Rate Active', message: 'Staff daily boarding rate is active at ₹30.00 per scan. Staff members can monitor boarding logs and dues in their portal.', is_published: 1, audience: 'staff', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 8640000000).toISOString() }
      ];
    }
    if (!this.data.registration_requests) this.data.registration_requests = [];
    if (!this.data.staff_boarding_charges) this.data.staff_boarding_charges = [];
    if (!this.data.staff_payments) this.data.staff_payments = [];
    if (!this.data.scan_records) this.data.scan_records = [];
    if (!this.data.payments) this.data.payments = [];
    this.scanIdSeq = (this.data.scan_records.length || 0) + 1;
    this.paymentIdSeq = (this.data.payments.length || 0) + 1;
    this.staffPaymentIdSeq = (this.data.staff_payments.length || 0) + 1;
    this.reqIdSeq = (this.data.registration_requests.reduce((max, r) => Math.max(max, r.id || 0), 0) || 0) + 1;
  }

  reload() {
    if (STATE_FILE && fs.existsSync(STATE_FILE)) {
      try {
        const reloaded = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
        if (reloaded && typeof reloaded === 'object') {
          this.data = reloaded;
          if (!this.data.registration_requests) this.data.registration_requests = [];
          if (!this.data.staff_boarding_charges) this.data.staff_boarding_charges = [];
          if (!this.data.staff_payments) this.data.staff_payments = [];
          if (!this.data.scan_records) this.data.scan_records = [];
          if (!this.data.payments) this.data.payments = [];
          if (!this.data.announcements) this.data.announcements = [];
        }
      } catch (_) {}
    }
  }

  save() {
    if (STATE_FILE) {
      try {
        fs.writeFileSync(STATE_FILE, JSON.stringify(this.data));
      } catch (_) {}
    }
  }

  async query(sql, params = []) {
    return this.execute(sql, params);
  }

  async execute(sql, params = []) {
    this.reload();
    const s = String(sql || '').trim();
    const upper = s.toUpperCase();

    // 1. SELECT 1
    if (upper === 'SELECT 1' || upper.startsWith('SELECT 1 ')) {
      return [[{ '1': 1 }], []];
    }

    // 2. SHOW TABLES
    if (upper.startsWith('SHOW TABLES')) {
      const tables = ['users', 'buses', 'routes', 'stops', 'students', 'staff', 'payments', 'scan_records', 'announcements', 'change_requests', 'registration_requests'];
      return [tables.map(t => ({ Tables_in_college_bus_demo: t })), []];
    }

    // 3. Health check counts
    if (upper.includes('SAMPLE_STUDENTS') && upper.includes('SAMPLE_STAFF')) {
      return [[{
        sample_students: this.data.students.length,
        sample_staff: this.data.staff.length,
        demo_users: this.data.users.length
      }], []];
    }

    // 4. CURRENT_DATE
    if (upper.includes('CURRENT_DATE() BOARDING_DATE')) {
      return [[{ boarding_date: new Date().toISOString().split('T')[0] }], []];
    }

    // 5. Users query: SELECT ... FROM users WHERE username=?
    if (upper.includes('FROM USERS WHERE USERNAME=')) {
      const targetUser = String(params[0] || '').toLowerCase();
      const user = this.data.users.find(u => String(u.username).toLowerCase() === targetUser);
      return [user ? [user] : [], []];
    }

    // 6. Users query: student_id or staff_id
    if (upper.includes('FROM USERS WHERE STUDENT_ID=')) {
      const sid = Number(params[0]);
      const user = this.data.users.find(u => Number(u.student_id) === sid);
      return [user ? [user] : [], []];
    }
    if (upper.includes('FROM USERS WHERE STAFF_ID=')) {
      const sid = Number(params[0]);
      const user = this.data.users.find(u => Number(u.staff_id) === sid);
      return [user ? [user] : [], []];
    }

    // 7. Students query: WHERE roll_number=?
    if (upper.includes('FROM STUDENTS') && upper.includes('ROLL_NUMBER=?')) {
      const roll = String(params[0] || '').trim();
      const student = this.data.students.find(st => String(st.roll_number).trim() === roll);
      if (student) {
        const enriched = {
          ...student,
          bus_name: 'Demo Bus 1',
          stop_name: 'Library Gate',
          route_name: 'North Campus'
        };
        return [[enriched], []];
      }
      return [[], []];
    }

    // 8. Staff query: WHERE staff_code=? OR barcode=?
    if (upper.includes('FROM STAFF') && (upper.includes('STAFF_CODE=?') || upper.includes('BARCODE=?'))) {
      const code = String(params[0] || '').trim().toUpperCase();
      const code2 = String(params[1] || code).trim().toUpperCase();
      const member = this.data.staff.find(st => 
        String(st.staff_code || '').toUpperCase() === code || 
        String(st.barcode || '').toUpperCase() === code ||
        String(st.staff_code || '').toUpperCase() === code2 || 
        String(st.barcode || '').toUpperCase() === code2
      );
      if (member) {
        const enriched = {
          ...member,
          bus_name: 'Demo Bus 1',
          stop_name: 'Library Gate',
          route_name: 'North Campus'
        };
        return [[enriched], []];
      }
      return [[], []];
    }

    // 9. INSERT INTO scan_records
    if (upper.startsWith('INSERT INTO SCAN_RECORDS')) {
      const newId = (this.data.scan_records.reduce((max, r) => Math.max(max, r.id || 0), 0) || 0) + 1;
      const now = new Date().toISOString();
      const isStaff = upper.includes('STAFF_ID') || upper.includes("'STAFF'") || (params && params.includes('staff'));
      const isStudent = !isStaff && (upper.includes('STUDENT_ID') || upper.includes("'STUDENT'") || (params && params.includes('student')));

      let roll_number = params[0] || null;
      let student_id = null;
      let staff_id = null;
      let scan_type = isStaff ? 'staff' : (isStudent ? 'student' : 'unknown');
      let result = 'Staff boarding recorded';
      let scanned_by = null;
      let bus_id = 1;

      if (isStaff) {
        staff_id = Number(params[1]) || null;
        scanned_by = params[2] || null;
        bus_id = params[3] || 1;
        result = 'Staff boarding recorded';
      } else if (isStudent) {
        student_id = Number(params[1]) || null;
        result = params[2] || 'Eligible';
        scanned_by = params[3] || null;
        bus_id = params[4] || 1;
      } else {
        result = params[2] || params[3] || 'Unknown/Unable to Verify';
        scanned_by = params[3] || null;
      }

      const record = {
        id: newId,
        roll_number,
        student_id,
        staff_id,
        scan_type,
        result,
        scanned_by,
        bus_id,
        created_at: now
      };
      this.data.scan_records.unshift(record);
      this.save();
      return [{ insertId: newId, affectedRows: 1 }, []];
    }

    // 9b. Staff boarding charges handlers (30 Rs per scan complete)
    if (upper.startsWith('INSERT INTO STAFF_BOARDING_CHARGES')) {
      const staffId = Number(params[0]);
      const bDate = params[1] || new Date().toISOString().split('T')[0];
      const rate = 30; // 30 Rs per scan complete
      const amt = 30;
      const scanId = Number(params[4]);
      const newChargeId = (this.data.staff_boarding_charges.reduce((max, c) => Math.max(max, c.id || 0), 0) || 0) + 1;
      const newCharge = {
        id: newChargeId,
        staff_id: staffId,
        boarding_date: bDate,
        daily_rate: rate,
        amount: amt,
        scan_record_id: scanId,
        created_at: new Date().toISOString()
      };
      this.data.staff_boarding_charges.unshift(newCharge);
      this.save();
      return [{ insertId: newChargeId, affectedRows: 1 }, []];
    }

    // Staff monthly charges summary
    if (upper.includes('FROM STAFF_BOARDING_CHARGES') && upper.includes('DATE_FORMAT(BOARDING_DATE') && upper.includes('GROUP BY')) {
      const sid = Number(params[0]);
      const charges = (this.data.staff_boarding_charges || []).filter(c => Number(c.staff_id) === sid);
      const groups = {};
      for (const c of charges) {
        const month = String(c.boarding_date || '').slice(0, 7) || new Date().toISOString().slice(0, 7);
        if (!groups[month]) groups[month] = { month, chargeable_days: 0, charges: 0 };
        groups[month].chargeable_days += 1;
        groups[month].charges += Number(c.amount || 0);
      }
      const monthly = Object.values(groups).sort((a, b) => b.month.localeCompare(a.month));
      return [monthly, []];
    }

    // Single charge query right after boarding scan
    if (upper.includes('FROM STAFF_BOARDING_CHARGES WHERE STAFF_ID=?') && upper.includes('AND BOARDING_DATE=?')) {
      const staffId = Number(params[0]);
      const bDate = params[1];
      const charge = this.data.staff_boarding_charges.find(c => Number(c.staff_id) === staffId && (!bDate || c.boarding_date === bDate)) || {
        id: 1,
        staff_id: staffId,
        boarding_date: bDate || new Date().toISOString().split('T')[0],
        daily_rate: 30,
        amount: 30,
        created_at: new Date().toISOString()
      };
      return [[charge], []];
    }

    // Totals query (sum of charges and sum of payments)
    if (upper.includes('SUM(AMOUNT) FROM STAFF_BOARDING_CHARGES') && upper.includes('SUM(AMOUNT) FROM STAFF_PAYMENTS')) {
      const sid = Number(params[0]);
      const charges = (this.data.staff_boarding_charges || []).filter(c => Number(c.staff_id) === sid).reduce((sum, c) => sum + Number(c.amount || 0), 0);
      const payments = (this.data.staff_payments || []).filter(p => Number(p.staff_id) === sid && p.status === 'Simulated').reduce((sum, p) => sum + Number(p.amount || 0), 0);
      return [[{ charges, payments }], []];
    }

    // List of charges for a staff member
    if (!upper.includes('FROM STAFF ST') && (upper.includes('FROM STAFF_BOARDING_CHARGES WHERE STAFF_ID=?') || upper.includes('FROM STAFF_BOARDING_CHARGES'))) {
      const sid = Number(params[0]);
      const list = (this.data.staff_boarding_charges || []).filter(c => Number(c.staff_id) === sid);
      return [list, []];
    }

    // UPDATE scan_records SET result=?,charge_id=? WHERE id=?
    if (upper.startsWith('UPDATE SCAN_RECORDS')) {
      const lastParamId = Number(params[params.length - 1]);
      const rec = this.data.scan_records.find(r => Number(r.id) === lastParamId);
      if (rec) {
        if (upper.includes('RESULT=?') && upper.includes('CHARGE_ID=?')) {
          rec.result = params[0];
          rec.charge_id = Number(params[1]);
        } else if (upper.includes('RESULT=?')) {
          rec.result = params[0];
        }
        this.save();
      }
      return [{ affectedRows: 1 }, []];
    }

    // Staff scan history query
    if (upper.includes('FROM SCAN_RECORDS WHERE STAFF_ID=?')) {
      const sid = Number(params[0]);
      const list = (this.data.scan_records || []).filter(r => Number(r.staff_id) === sid);
      return [list, []];
    }

    // Student scan history query
    if (upper.includes('FROM SCAN_RECORDS WHERE STUDENT_ID=?')) {
      const sid = Number(params[0]);
      const list = (this.data.scan_records || []).filter(r => Number(r.student_id) === sid);
      return [list, []];
    }

    // 10. SELECT created_at FROM scan_records WHERE id=?
    if (upper.includes('FROM SCAN_RECORDS WHERE ID=')) {
      const targetId = Number(params[0]);
      const rec = this.data.scan_records.find(r => r.id === targetId);
      return [[{ created_at: rec ? rec.created_at : new Date().toISOString() }], []];
    }

    // 11. Announcements
    // 11a. INSERT INTO announcements (title,message,is_published,audience,expires_at) VALUES (?,?,TRUE,?,?)
    if (upper.startsWith('INSERT INTO ANNOUNCEMENTS')) {
      const title = String(params[0] || '').trim();
      const message = String(params[1] || '').trim();
      const audience = String(params[2] || 'everyone');
      const rawExpires = params[3];
      const expires_at = rawExpires ? new Date(rawExpires).toISOString() : new Date(Date.now() + 86400000 * 365).toISOString();
      const newId = (this.data.announcements.reduce((max, a) => Math.max(max, Number(a.id) || 0), 0) || 0) + 1;
      const now = new Date().toISOString();
      const newAnnouncement = {
        id: newId,
        title,
        message,
        is_published: 1,
        audience,
        expires_at,
        created_at: now,
        updated_at: now
      };
      this.data.announcements.push(newAnnouncement);
      this.save();
      return [{ affectedRows: 1, insertId: newId }, []];
    }

    // 11b. UPDATE announcements SET title=?,message=?,audience=?,expires_at=?,is_published=TRUE WHERE id=?
    if (upper.startsWith('UPDATE ANNOUNCEMENTS')) {
      const title = String(params[0] || '').trim();
      const message = String(params[1] || '').trim();
      const audience = String(params[2] || 'everyone');
      const rawExpires = params[3];
      const expires_at = rawExpires ? new Date(rawExpires).toISOString() : new Date(Date.now() + 86400000 * 365).toISOString();
      const targetId = Number(params[params.length - 1]);
      const ann = this.data.announcements.find(a => Number(a.id) === targetId);
      if (ann) {
        ann.title = title;
        ann.message = message;
        ann.audience = audience;
        ann.expires_at = expires_at;
        ann.is_published = 1;
        ann.updated_at = new Date().toISOString();
        this.save();
        return [{ affectedRows: 1 }, []];
      }
      return [{ affectedRows: 0 }, []];
    }

    // 11c. DELETE FROM announcements WHERE id=?
    if (upper.startsWith('DELETE FROM ANNOUNCEMENTS')) {
      const targetId = Number(params[0]);
      const initialLen = this.data.announcements.length;
      this.data.announcements = this.data.announcements.filter(a => Number(a.id) !== targetId);
      const affectedRows = initialLen - this.data.announcements.length;
      if (affectedRows > 0) this.save();
      return [{ affectedRows }, []];
    }

    // 11d. Check announcement existence by id: SELECT id FROM announcements WHERE id=?
    if (upper.includes('FROM ANNOUNCEMENTS') && upper.includes('WHERE ID=')) {
      const targetId = Number(params[0]);
      const a = (this.data.announcements || []).find(x => Number(x.id) === targetId);
      return [a ? [{ id: a.id }] : [], []];
    }

    // 11e. Audience-filtered announcements for students / staff:
    // SELECT id,title,message,created_at,DATE_FORMAT(expires_at,'%Y-%m-%dT%H:%i:%s.%fZ') expires_at FROM announcements WHERE is_published=TRUE AND expires_at>UTC_TIMESTAMP(3) AND audience IN ('everyone',?) ORDER BY created_at DESC,id DESC
    if (upper.includes('FROM ANNOUNCEMENTS') && upper.includes('AUDIENCE IN')) {
      const targetAudience = params && params[0] ? String(params[0]) : null;
      const now = Date.now();
      const valid = (this.data.announcements || []).filter(a => {
        if (!a.is_published) return false;
        const exp = a.expires_at ? new Date(a.expires_at).getTime() : Infinity;
        if (exp <= now) return false;
        if (targetAudience && !['everyone', targetAudience].includes(a.audience)) return false;
        return true;
      });
      valid.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0) || (Number(b.id || 0) - Number(a.id || 0)));
      return [valid.map(a => ({
        id: a.id,
        title: a.title,
        message: a.message,
        created_at: a.created_at,
        expires_at: a.expires_at
      })), []];
    }

    // 11f. Admin announcements list (all announcements, including expired flag):
    if (upper.includes('FROM ANNOUNCEMENTS')) {
      const now = Date.now();
      const all = [...(this.data.announcements || [])];
      all.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0) || (Number(b.id || 0) - Number(a.id || 0)));
      return [all.map(a => {
        const exp = a.expires_at ? new Date(a.expires_at).getTime() : Infinity;
        return {
          id: a.id,
          title: a.title,
          message: a.message,
          audience: a.audience || 'everyone',
          is_published: a.is_published ? 1 : 0,
          created_at: a.created_at,
          expires_at: a.expires_at || new Date(Date.now() + 8640000000).toISOString(),
          updated_at: a.updated_at || a.created_at,
          expired: exp <= now ? 1 : 0
        };
      }), []];
    }

    // 12. Routes
    if (upper.includes('FROM ROUTES') && (upper.includes('WHERE ID=') || upper.includes('WHERE R.ID='))) {
      const targetId = Number(params[0]);
      const rt = this.data.routes.find(r => Number(r.id) === targetId);
      return [rt ? [rt] : [], []];
    }
    if (upper.includes('FROM ROUTES')) {
      return [this.data.routes, []];
    }

    // 13. Buses
    if (upper.includes('FROM BUSES') && (upper.includes('WHERE ID=') || upper.includes('WHERE B.ID='))) {
      const targetId = Number(params[0]);
      const b = this.data.buses.find(bus => Number(bus.id) === targetId);
      return [b ? [b] : [], []];
    }
    if (upper.includes('FROM BUSES')) {
      return [this.data.buses, []];
    }

    // 14. Stops
    if (upper.includes('FROM STOPS') && (upper.includes('WHERE ID=') || upper.includes('WHERE ST.ID='))) {
      const targetId = Number(params[0]);
      const st = this.data.stops.find(s => Number(s.id) === targetId);
      return [st ? [st] : [], []];
    }
    if (upper.includes('FROM STOPS')) {
      return [this.data.stops, []];
    }

    // 15. Admin summary
    if (upper.includes('COUNT(*) TOTAL, SUM(FEE_STATUS="PENDING") PENDING FROM STUDENTS')) {
      const pending = this.data.students.filter(st => st.fee_status === 'Pending').length;
      return [[{ total: this.data.students.length, pending }], []];
    }
    if (upper.includes('COUNT(*) TOTAL FROM SCAN_RECORDS')) {
      return [[{ total: this.data.scan_records.length }], []];
    }
    if (upper.includes('SELECT SR.ID,SR.ROLL_NUMBER')) {
      const sorted = [...(this.data.scan_records || [])].sort((a, b) => {
        const tA = new Date(a.created_at || 0).getTime();
        const tB = new Date(b.created_at || 0).getTime();
        if (tB !== tA) return tB - tA;
        return (b.id || 0) - (a.id || 0);
      });
      const recent = sorted.slice(0, 50).map(sr => {
        let student_name = null;
        let staff_name = null;
        const code = String(sr.roll_number || '').trim();
        const isStaffFormat = /^\d{8}$/.test(code) || code.startsWith('STF') || sr.scan_type === 'staff';

        if (sr.staff_id) {
          const st = (this.data.staff || []).find(s => Number(s.id) === Number(sr.staff_id));
          if (st) staff_name = st.full_name;
        }
        if (!staff_name && isStaffFormat) {
          const st = (this.data.staff || []).find(s => 
            String(s.staff_code || '').toUpperCase() === code.toUpperCase() || 
            String(s.barcode || '') === code
          );
          if (st) {
            staff_name = st.full_name;
          } else if (/^\d{8}$/.test(code)) {
            const num = parseInt(code, 10);
            const suffix = String(num % 1000).padStart(3, '0');
            const fb = (this.data.staff || []).find(s => s.staff_code === `STF${suffix}`);
            if (fb) staff_name = fb.full_name;
          }
        }
        if (sr.student_id) {
          const s = (this.data.students || []).find(stu => Number(stu.id) === Number(sr.student_id));
          if (s) student_name = s.full_name;
        } else if (sr.scan_type === 'student' || /^\d{6}$/.test(code)) {
          const s = (this.data.students || []).find(stu => String(stu.roll_number) === code);
          if (s) student_name = s.full_name;
        }
        const bus = (this.data.buses || []).find(b => Number(b.id) === Number(sr.bus_id)) || (this.data.buses || [])[0];
        const isStaff = sr.scan_type === 'staff' || !!staff_name || isStaffFormat;
        return {
          id: sr.id,
          roll_number: sr.roll_number,
          scan_type: isStaff ? 'staff' : (sr.scan_type || 'student'),
          student_name,
          staff_name,
          result: sr.result,
          bus_name: bus ? bus.bus_name : 'Demo Bus 1',
          created_at: sr.created_at
        };
      });
      return [recent, []];
    }

    // 15b. Student registration duplicate / existing check
    if (upper.includes('FROM STUDENTS') && upper.includes('ROLL_NUMBER=? OR FULL_NAME LIKE ?')) {
      const roll = String(params[0] || '').trim();
      const nameSearch = String(params[1] || '').replace(/%/g, '').toLowerCase().trim();
      const matches = this.data.students.filter(s =>
        (roll && String(s.roll_number) === roll) ||
        (nameSearch && String(s.full_name).toLowerCase().includes(nameSearch))
      ).slice(0, 5).map(s => ({
        id: s.roll_number,
        full_name: s.full_name,
        department: s.department,
        details: `Year ${s.year_of_study || 1}`
      }));
      return [matches, []];
    }

    // 15c. Student query by roll number
    if (upper.includes('FROM STUDENTS') && upper.includes('ROLL_NUMBER=?')) {
      const roll = String(params[0] || '').trim();
      const st = this.data.students.find(s => String(s.roll_number) === roll);
      return [st ? [st] : [], []];
    }

    // 15d. Student query by exact ID
    if (upper.includes('FROM STUDENTS') && (upper.includes('WHERE S.ID=') || upper.includes('WHERE ID='))) {
      const sid = Number(params[0]);
      const st = this.data.students.find(s => Number(s.id) === sid);
      return [st ? [{ ...st, bus_name: 'Demo Bus 1', stop_name: 'Library Gate', route_name: 'North Campus' }] : [], []];
    }

    // 15e. INSERT INTO students
    if (upper.startsWith('INSERT INTO STUDENTS')) {
      const newId = (this.data.students.reduce((max, s) => Math.max(max, s.id || 0), 0) || 0) + 1;
      const avgFee = this.data.students.length
        ? Math.round(this.data.students.reduce((sum, s) => sum + (Number(s.annual_fee) || 0), 0) / this.data.students.length)
        : 12000;
      const newStudent = {
        id: newId,
        roll_number: String(params[0]),
        full_name: String(params[1]),
        department: String(params[2]),
        year_of_study: Number(params[3]),
        bus_id: Number(params[4]),
        stop_id: Number(params[5]),
        fee_status: avgFee === 0 ? 'Paid' : 'Pending',
        amount_due: avgFee,
        annual_fee: avgFee,
        amount_paid: 0,
        phone: String(params[6] || ''),
        address: String(params[7] || '')
      };
      this.data.students.push(newStudent);
      this.save();
      return [{ insertId: newId, affectedRows: 1 }, []];
    }

    // 16. Admin students list
    if (upper.includes('FROM STUDENTS S LEFT JOIN BUSES B') || upper.includes('ROLL_NUMBER LIKE ?')) {
      const search = String(params[0] || '').replace(/%/g, '').toLowerCase();
      const filtered = this.data.students.filter(st => 
        !search || 
        String(st.roll_number).toLowerCase().includes(search) || 
        String(st.full_name).toLowerCase().includes(search)
      ).map(st => ({
        ...st,
        bus_name: 'Demo Bus 1',
        stop_name: 'Library Gate'
      }));
      return [filtered, []];
    }

    // 17. Staff registration duplicate / existing check
    if (upper.includes('FROM STAFF') && upper.includes('STAFF_CODE=? OR BARCODE=? OR FULL_NAME LIKE ?')) {
      const code = String(params[0] || '').trim();
      const barcode = String(params[1] || '').trim();
      const nameSearch = String(params[2] || '').replace(/%/g, '').toLowerCase().trim();
      const matches = this.data.staff.filter(s =>
        (code && String(s.staff_code) === code) ||
        (barcode && String(s.barcode) === barcode) ||
        (nameSearch && String(s.full_name).toLowerCase().includes(nameSearch))
      ).slice(0, 5).map(s => ({
        id: s.staff_code,
        full_name: s.full_name,
        department: s.department,
        details: `₹${s.daily_transport_rate}/day`
      }));
      return [matches, []];
    }

    // 17b. Staff query by code or barcode
    if (upper.includes('FROM STAFF') && (upper.includes('STAFF_CODE=? OR BARCODE=?') || upper.includes('STAFF_CODE=?'))) {
      const code = String(params[0] || '').trim();
      const barcode = String(params[1] || code).trim();
      const st = this.data.staff.find(s => String(s.staff_code) === code || (s.barcode && String(s.barcode) === barcode));
      return [st ? [st] : [], []];
    }

    // 17c. INSERT INTO staff
    if (upper.startsWith('INSERT INTO STAFF')) {
      const newId = (this.data.staff.reduce((max, s) => Math.max(max, s.id || 0), 0) || 0) + 1;
      const avgRate = this.data.staff.length
        ? Math.round(this.data.staff.reduce((sum, s) => sum + (Number(s.daily_transport_rate) || 0), 0) / this.data.staff.length)
        : 30;
      const code = String(params[0]);
      const is8Digit = /^\d{8}$/.test(code);
      const newStaff = {
        id: newId,
        staff_code: code,
        barcode: params[1] ? String(params[1]) : (is8Digit ? code : `80000${String(newId).padStart(3, '0')}`),
        full_name: String(params[2]),
        department: String(params[3]),
        daily_transport_rate: avgRate,
        phone: String(params[4] || ''),
        address: String(params[5] || ''),
        bus_id: Number(params[6]),
        stop_id: Number(params[7])
      };
      this.data.staff.push(newStaff);
      this.save();
      return [{ insertId: newId, affectedRows: 1 }, []];
    }

    // 17d. Admin staff list
    if (upper.includes('FROM STAFF ST LEFT JOIN')) {
      const search = String(params[0] || '').replace(/%/g, '').toLowerCase();
      const filtered = (this.data.staff || []).filter(st => 
        !search || 
        String(st.staff_code || '').toLowerCase().includes(search) || 
        (st.barcode && String(st.barcode).toLowerCase().includes(search)) || 
        String(st.full_name || '').toLowerCase().includes(search)
      ).map(st => {
        const charges = (this.data.staff_boarding_charges || []).filter(c => Number(c.staff_id) === Number(st.id));
        const payments = (this.data.staff_payments || []).filter(p => Number(p.staff_id) === Number(st.id) && p.status === 'Simulated');
        const total_charges = charges.reduce((sum, c) => sum + Number(c.amount || 0), 0);
        const total_payments = payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
        const chargeable_days = charges.length;
        const balance = Math.max(0, total_charges - total_payments);
        return {
          ...st,
          chargeable_days,
          total_charges,
          total_payments,
          balance
        };
      });
      return [filtered, []];
    }

    // 17e. Staff query by ID
    if (upper.includes('FROM STAFF ST') && upper.includes('WHERE ST.ID=')) {
      const sid = Number(params[0]);
      const st = this.data.staff.find(s => s.id === sid) || this.data.staff[0];
      return [st ? [{ ...st, bus_name: 'Demo Bus 1', stop_name: 'Library Gate', route_name: 'North Campus' }] : [], []];
    }

    // 18. Users queries and inserts
    if (upper.includes('FROM USERS WHERE USERNAME=?')) {
      const u = String(params[0] || '').trim();
      const user = this.data.users.find(usr => usr.username === u);
      return [user ? [user] : [], []];
    }

    if (upper.startsWith('INSERT INTO USERS')) {
      const newId = (this.data.users.reduce((max, u) => Math.max(max, u.id || 0), 0) || 0) + 1;
      const isStudent = upper.includes('STUDENT_ID') || upper.includes("'STUDENT'");
      const username = String(params[0]);
      const hash = String(params[1]);
      let role = isStudent ? 'student' : 'staff_passenger';
      let targetId = null;
      if (params.length === 3) {
        targetId = Number(params[2]);
      } else if (params.length >= 4) {
        role = String(params[2]);
        targetId = Number(params[3]);
      }
      const newUser = {
        id: newId,
        username,
        password_hash: hash,
        role,
        student_id: isStudent ? targetId : null,
        staff_id: !isStudent ? targetId : null,
        created_at: new Date().toISOString()
      };
      this.data.users.push(newUser);
      this.save();
      return [{ insertId: newId, affectedRows: 1 }, []];
    }

    if (upper.startsWith('UPDATE USERS SET')) {
      const targetId = Number(params[params.length - 1]);
      const user = this.data.users.find(u => u.id === targetId);
      if (user) {
        user.password_hash = params[0];
        if (params[1]) user.student_id = Number(params[1]);
      }
      this.save();
      return [{ affectedRows: 1 }, []];
    }

    // 18b. UPDATE students SET amount_paid=?,amount_due=?,fee_status=? WHERE id=?
    if (upper.startsWith('UPDATE STUDENTS SET AMOUNT_PAID=')) {
      const paid = Number(params[0]);
      const due = Number(params[1]);
      const status = String(params[2]);
      const sid = Number(params[3]);
      const st = this.data.students.find(s => Number(s.id) === sid);
      if (st) {
        st.amount_paid = paid;
        st.amount_due = due;
        st.fee_status = status;
      }
      this.save();
      return [{ affectedRows: 1 }, []];
    }

    // 19. Payments handlers
    if (upper.startsWith('INSERT INTO PAYMENTS')) {
      const pid = this.paymentIdSeq++;
      const newPay = {
        id: pid,
        student_id: Number(params[0]),
        amount: Number(params[1]),
        status: params[2] || 'Simulated',
        reference: params[3],
        request_key: params[4],
        method: params[5] || 'SIMULATED',
        created_at: new Date().toISOString()
      };
      this.data.payments.unshift(newPay);
      this.save();
      return [{ insertId: pid, affectedRows: 1 }, []];
    }

    if (upper.includes('FROM PAYMENTS') && upper.includes('REQUEST_KEY=?')) {
      const sid = Number(params[0]);
      const key = String(params[1]);
      const p = this.data.payments.find(pay => Number(pay.student_id) === sid && pay.request_key === key);
      return [p ? [p] : [], []];
    }

    if (upper.includes('FROM PAYMENTS') && upper.includes('STUDENT_ID=?')) {
      const sid = Number(params[0]);
      const list = this.data.payments.filter(pay => Number(pay.student_id) === sid);
      return [list, []];
    }

    if (upper.includes('FROM PAYMENTS')) {
      return [this.data.payments, []];
    }

    // 19b. Staff payments handlers
    if (upper.startsWith('INSERT INTO STAFF_PAYMENTS')) {
      const pid = this.staffPaymentIdSeq++;
      const newPay = {
        id: pid,
        staff_id: Number(params[0]),
        amount: Number(params[1]),
        status: params[2] || 'Simulated',
        reference: params[3],
        request_key: params[4],
        method: params[5] || 'SIMULATED',
        created_at: new Date().toISOString()
      };
      this.data.staff_payments.unshift(newPay);
      this.save();
      return [{ insertId: pid, affectedRows: 1 }, []];
    }

    if (upper.includes('FROM STAFF_PAYMENTS') && upper.includes('REQUEST_KEY=?')) {
      const sid = Number(params[0]);
      const key = String(params[1]);
      const p = this.data.staff_payments.find(pay => Number(pay.staff_id) === sid && pay.request_key === key);
      return [p ? [p] : [], []];
    }

    if (upper.includes('SUM(AMOUNT) FROM STAFF_BOARDING_CHARGES') && upper.includes('SUM(AMOUNT) FROM STAFF_PAYMENTS')) {
      const sid = Number(params[0]);
      const charges = this.data.staff_boarding_charges.filter(c => Number(c.staff_id) === sid).reduce((sum, c) => sum + Number(c.amount || 0), 0);
      const payments = this.data.staff_payments.filter(p => Number(p.staff_id) === sid && p.status === 'Simulated').reduce((sum, p) => sum + Number(p.amount || 0), 0);
      return [[{ charges, payments }], []];
    }

    if (upper.includes('FROM STAFF_PAYMENTS')) {
      const sid = Number(params[0]);
      const list = this.data.staff_payments.filter(p => Number(p.staff_id) === sid);
      return [list, []];
    }

    // 20. Registration requests
    if (upper.startsWith('INSERT INTO REGISTRATION_REQUESTS')) {
      const reqId = this.reqIdSeq++;
      const newReq = {
        id: reqId,
        role: params[0],
        username: params[1],
        password_hash: params[2],
        full_name: params[3],
        department: params[4],
        phone: params[5],
        address: params[6],
        year_of_study: params[7],
        preferred_route_id: params[8],
        status: 'Pending',
        rejection_reason: null,
        reviewed_by: null,
        reviewed_at: null,
        created_at: new Date().toISOString()
      };
      this.data.registration_requests.unshift(newReq);
      this.save();
      return [{ insertId: reqId, affectedRows: 1 }, []];
    }

    if (upper.startsWith('UPDATE REGISTRATION_REQUESTS')) {
      if (upper.includes("STATUS='APPROVED'")) {
        const reviewedBy = Number(params[0]);
        const reqId = Number(params[1]);
        const r = this.data.registration_requests.find(x => x.id === reqId);
        if (r) {
          r.status = 'Approved';
          r.rejection_reason = null;
          r.reviewed_by = reviewedBy;
          r.reviewed_at = new Date().toISOString();
        }
        this.save();
        return [{ affectedRows: r ? 1 : 0 }, []];
      }
      if (upper.includes("STATUS='REJECTED'")) {
        const reason = String(params[0] || '');
        const reviewedBy = Number(params[1]);
        const reqId = Number(params[2]);
        const r = this.data.registration_requests.find(x => x.id === reqId);
        if (r) {
          r.status = 'Rejected';
          r.rejection_reason = reason;
          r.reviewed_by = reviewedBy;
          r.reviewed_at = new Date().toISOString();
        }
        this.save();
        return [{ affectedRows: r ? 1 : 0 }, []];
      }
      this.save();
      return [{ affectedRows: 1 }, []];
    }

    if (upper.includes('FROM REGISTRATION_REQUESTS') && (upper.includes('WHERE ID=') || upper.includes('WHERE RR.ID='))) {
      const targetId = Number(params[0]);
      const r = this.data.registration_requests.find(x => x.id === targetId);
      return [r ? [r] : [], []];
    }

    if (upper.includes('FROM REGISTRATION_REQUESTS') && upper.includes('WHERE USERNAME=?')) {
      const u = String(params[0]).trim();
      const matches = this.data.registration_requests.filter(x => x.username === u).sort((a,b) => b.id - a.id);
      return [matches.length ? [matches[0]] : [], []];
    }

    if (upper.includes('FROM REGISTRATION_REQUESTS') && upper.includes('STATUS IN')) {
      const u = String(params[0]).trim();
      const matches = this.data.registration_requests.filter(x => x.username === u && ['Pending', 'Approved'].includes(x.status));
      return [matches.map(m => ({ id: m.id })), []];
    }

    if (upper.includes('FROM REGISTRATION_REQUESTS')) {
      const search = params && params[0] ? String(params[0]).replace(/%/g, '').toLowerCase().trim() : '';
      const statusFilter = params && params[2] ? String(params[2]) : 'all';
      const roleFilter = params && params[4] ? String(params[4]) : 'all';
      const filtered = this.data.registration_requests.filter(r => {
        if (statusFilter && statusFilter !== 'all' && r.status !== statusFilter) return false;
        if (roleFilter && roleFilter !== 'all' && r.role !== roleFilter) return false;
        if (search) {
          const u = String(r.username || '').toLowerCase();
          const n = String(r.full_name || '').toLowerCase();
          if (!u.includes(search) && !n.includes(search)) return false;
        }
        return true;
      }).map(r => {
        const route = this.data.routes.find(rt => Number(rt.id) === Number(r.preferred_route_id));
        return {
          ...r,
          route_name: route ? route.route_name : null
        };
      });
      return [filtered, []];
    }

    // 21. Default fallback
    console.warn('[InMemoryDB] Unhandled SQL Query:', s);
    return [[], []];
  }

  async getConnection() {
    const self = this;
    return {
      query: (sql, params) => self.execute(sql, params),
      execute: (sql, params) => self.execute(sql, params),
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {},
      release: () => {}
    };
  }

  async end() {}
}

module.exports = InMemoryDB;
