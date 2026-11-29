const fs = require('fs');
const path = require('path');

let seedData = null;
try {
  const seedFile = path.join(__dirname, 'seed-data.json');
  if (fs.existsSync(seedFile)) {
    seedData = JSON.parse(fs.readFileSync(seedFile, 'utf8'));
  }
} catch (e) {
  console.warn('Could not load seed-data.json:', e.message);
}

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
        { id: 1, title: 'CampusRide Fleet Live', message: 'College bus boarding gate active across all campus routes.', is_published: 1, audience: 'everyone', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 8640000000).toISOString() }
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
    this.reqIdSeq = 1;
  }

  async query(sql, params = []) {
    return this.execute(sql, params);
  }

  async execute(sql, params = []) {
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
      const newId = this.scanIdSeq++;
      const now = new Date().toISOString();
      const record = {
        id: newId,
        roll_number: params[0] || null,
        student_id: params[1] || null,
        staff_id: params[1] || null,
        scan_type: params[1] === 'staff' ? 'staff' : (params[2] || 'student'),
        result: params[2] || params[3] || 'Eligible',
        scanned_by: params[3] || null,
        bus_id: params[4] || 1,
        created_at: now
      };
      this.data.scan_records.unshift(record);
      return [{ insertId: newId, affectedRows: 1 }, []];
    }

    // 9b. Staff boarding charges handlers
    if (upper.startsWith('INSERT INTO STAFF_BOARDING_CHARGES')) {
      const staffId = Number(params[0]);
      const bDate = params[1] || new Date().toISOString().split('T')[0];
      const rate = Number(params[2]) || 30;
      const amt = Number(params[3]) || rate;
      const scanId = Number(params[4]);
      const existing = this.data.staff_boarding_charges.find(c => Number(c.staff_id) === staffId && c.boarding_date === bDate);
      if (existing) {
        return [{ insertId: existing.id, affectedRows: 0 }, []];
      }
      const newChargeId = this.data.staff_boarding_charges.length + 1;
      const newCharge = {
        id: newChargeId,
        staff_id: staffId,
        boarding_date: bDate,
        daily_rate: rate,
        amount: amt,
        scan_record_id: scanId,
        created_at: new Date().toISOString()
      };
      this.data.staff_boarding_charges.push(newCharge);
      return [{ insertId: newChargeId, affectedRows: 1 }, []];
    }

    if (upper.includes('FROM STAFF_BOARDING_CHARGES WHERE STAFF_ID=?')) {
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

    if (upper.includes('FROM STAFF_BOARDING_CHARGES')) {
      const sid = Number(params[0]);
      const list = this.data.staff_boarding_charges.filter(c => Number(c.staff_id) === sid);
      return [list, []];
    }

    if (upper.startsWith('UPDATE SCAN_RECORDS')) {
      return [{ affectedRows: 1 }, []];
    }

    // 10. SELECT created_at FROM scan_records WHERE id=?
    if (upper.includes('FROM SCAN_RECORDS WHERE ID=')) {
      const targetId = Number(params[0]);
      const rec = this.data.scan_records.find(r => r.id === targetId);
      return [[{ created_at: rec ? rec.created_at : new Date().toISOString() }], []];
    }

    // 11. Announcements
    if (upper.includes('FROM ANNOUNCEMENTS')) {
      return [this.data.announcements.map(a => ({
        ...a,
        expires_at: a.expires_at || new Date(Date.now() + 8640000000).toISOString()
      })), []];
    }

    // 12. Routes
    if (upper.includes('FROM ROUTES')) {
      return [this.data.routes, []];
    }

    // 13. Buses
    if (upper.includes('FROM BUSES')) {
      return [this.data.buses, []];
    }

    // 14. Stops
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
      const recent = this.data.scan_records.slice(0, 30).map(sr => ({
        ...sr,
        student_name: 'Aarav Demo',
        staff_name: 'Meena Demo',
        bus_name: 'Demo Bus 1'
      }));
      return [recent, []];
    }

    // 15b. Student query by exact ID
    if (upper.includes('FROM STUDENTS') && (upper.includes('WHERE S.ID=') || upper.includes('WHERE ID='))) {
      const sid = Number(params[0]);
      const st = this.data.students.find(s => Number(s.id) === sid);
      return [st ? [{ ...st, bus_name: 'Demo Bus 1', stop_name: 'Library Gate', route_name: 'North Campus' }] : [], []];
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

    // 17. Admin staff list
    if (upper.includes('FROM STAFF ST LEFT JOIN')) {
      const search = String(params[0] || '').replace(/%/g, '').toLowerCase();
      const filtered = this.data.staff.filter(st => 
        !search || 
        String(st.staff_code).toLowerCase().includes(search) || 
        String(st.full_name).toLowerCase().includes(search)
      ).map(st => ({
        ...st,
        chargeable_days: 12,
        total_charges: 360,
        total_payments: 360,
        balance: 0
      }));
      return [filtered, []];
    }

    // 18. Student queries by ID (with or without alias S, with or without FOR UPDATE)
    if (upper.includes('FROM STUDENTS') && (upper.includes('WHERE S.ID=') || upper.includes('WHERE ID='))) {
      const sid = Number(params[0]);
      const st = this.data.students.find(s => Number(s.id) === sid) || this.data.students[0];
      return [st ? [{ ...st, bus_name: 'Demo Bus 1', stop_name: 'Library Gate', route_name: 'North Campus' }] : [], []];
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
      return [{ affectedRows: 1 }, []];
    }

    if (upper.includes('FROM STAFF ST') && upper.includes('WHERE ST.ID=')) {
      const sid = Number(params[0]);
      const st = this.data.staff.find(s => s.id === sid) || this.data.staff[0];
      return [st ? [{ ...st, bus_name: 'Demo Bus 1', stop_name: 'Library Gate', route_name: 'North Campus' }] : [], []];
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
      this.data.registration_requests.unshift({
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
        created_at: new Date().toISOString()
      });
      return [{ insertId: reqId, affectedRows: 1 }, []];
    }
    if (upper.includes('FROM REGISTRATION_REQUESTS')) {
      return [this.data.registration_requests, []];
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
