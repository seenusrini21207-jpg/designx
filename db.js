const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const mysql = require('mysql2/promise');
const InMemoryDB = require('./database/in-memory-db');

let pool = null;
let inMemoryInstance = null;
let mockFallbackActive = false;

function getInMemory() {
  if (!inMemoryInstance) {
    inMemoryInstance = new InMemoryDB();
  }
  return inMemoryInstance;
}

const hasRemoteConfig = !!process.env.DATABASE_URL || (!!process.env.DB_HOST && !!process.env.DB_USER);

if (hasRemoteConfig) {
  try {
    pool = process.env.DATABASE_URL
      ? mysql.createPool(process.env.DATABASE_URL)
      : mysql.createPool({
          host: process.env.DB_HOST || '127.0.0.1',
          port: Number(process.env.DB_PORT) || 3306,
          user: process.env.DB_USER,
          password: process.env.DB_PASSWORD,
          database: process.env.DB_NAME || 'college_bus_demo',
          waitForConnections: true,
          connectionLimit: 5,
          decimalNumbers: true
        });
  } catch (err) {
    console.warn('[db] MySQL pool initialization error, falling back to in-memory demo engine:', err.message);
    pool = null;
  }
}

const dbWrapper = {
  get isMock() {
    return !pool || mockFallbackActive;
  },
  syncOps(ops) {
    if (!pool || mockFallbackActive) return getInMemory().syncOps(ops);
  },
  exportOps() {
    if (!pool || mockFallbackActive) return getInMemory().exportOps();
    return [];
  },
  async query(sql, params = []) {
    if (pool) {
      try {
        const res = await pool.query(sql, params);
        mockFallbackActive = false;
        return res;
      } catch (err) {
        if (['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST'].includes(err.code)) {
          mockFallbackActive = true;
          return await getInMemory().query(sql, params);
        }
        throw err;
      }
    }
    return await getInMemory().query(sql, params);
  },
  async execute(sql, params = []) {
    if (pool) {
      try {
        const res = await pool.execute(sql, params);
        mockFallbackActive = false;
        return res;
      } catch (err) {
        if (['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST'].includes(err.code)) {
          mockFallbackActive = true;
          return await getInMemory().execute(sql, params);
        }
        throw err;
      }
    }
    return await getInMemory().execute(sql, params);
  },
  async getConnection() {
    if (pool) {
      try {
        const conn = await pool.getConnection();
        mockFallbackActive = false;
        return conn;
      } catch (err) {
        if (['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST'].includes(err.code)) {
          mockFallbackActive = true;
          return await getInMemory().getConnection();
        }
        throw err;
      }
    }
    return await getInMemory().getConnection();
  },
  async end() {
    if (pool) {
      try { await pool.end(); } catch (_) {}
    }
  }
};

module.exports = dbWrapper;
