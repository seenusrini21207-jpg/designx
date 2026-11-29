# CampusRide · College Bus Transit & QR Boarding Gate

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/seenusrini21207-jpg/seenu)
[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com)
[![GitHub Repository](https://img.shields.io/badge/GitHub-seenusrini21207--jpg%2Fseenu-blue?logo=github)](https://github.com/seenusrini21207-jpg/seenu)

An intelligent College Bus Transport Desk and high-sensitivity QR Code Scanner system built with Node.js, Express, MySQL, jsQR, and ZXing.

---

## 🌐 Live Website Access

- **Public HTTPS Live URL:** [https://cursor-legislation-required-dependence.trycloudflare.com](https://cursor-legislation-required-dependence.trycloudflare.com)
- **Local Development URL:** [http://localhost:3000](http://localhost:3000)

> Anyone visiting the link can immediately scan QR codes or check verification status — **no login required**!

---

## 🚀 Public Guest Mode (No Login Required)

Public users and visitors can access the scanner directly:
1. Click **`🚌 Launch Bus QR Scanner`** on the home page.
2. Hold any student or staff QR code in view of your camera (or ESP32-CAM stream).
3. The system scans and displays the real-time boarding eligibility instantly.

---

## ☁️ How to Deploy on Vercel Server (1-Click)

The repository is configured for **Vercel Serverless Hosting** (`vercel.json` + `api/index.js` + static edge CDN).

### Step 1: 1-Click Import to Vercel
1. Open [**Vercel New Project**](https://vercel.com/new/clone?repository-url=https://github.com/seenusrini21207-jpg/seenu).
2. Sign in with your GitHub account: **`seenusrini21207-jpg`**.
3. Select your repository: **`seenu`**.
4. Click **Create** / **Deploy**. Vercel will build and assign you an instant live URL:
   `https://seenu.vercel.app` (or custom name).

### Step 2: Connect Cloud Database (Optional for persistent multi-user data)
In Vercel **Project Settings** > **Environment Variables**, add:
- `DATABASE_URL` = Your MySQL connection string (e.g. from [TiDB Cloud Free Serverless](https://tidbcloud.com/) or [Aiven MySQL](https://aiven.io/)).

---
   - Create a free cloud MySQL database on [TiDB Cloud Serverless](https://tidbcloud.com/) or [Aiven](https://aiven.io/).
   - Copy your connection string into Render's Environment Variables as `DATABASE_URL` (or set `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`).
6. Click **Deploy Web Service**! Render will give you a permanent URL like `https://campusride-transport.onrender.com` that stays online 24/7 without needing your laptop.

### Option 2: Deploy to Railway
1. Go to [Railway.app](https://railway.app) and sign in with GitHub.
2. Click **New Project** > **Deploy from GitHub repo** > `seenusrini21207-jpg/seenu`.
3. Click **Add Plugin** > **MySQL**. Railway automatically binds `DATABASE_URL`!

---

## 🔑 Demo Accounts & Test Credentials

| Role | Username | Password | Purpose |
| :--- | :--- | :--- | :--- |
| **Public User** | *(No login needed)* | *(None)* | Instant QR Scanner & Eligibility Check |
| **Admin** | `admin` | `admin-demo-123` | Full Dashboard, Roster Management & Annoucements |
| **Bus Staff** | `staff` | `staff-demo-123` | Boarding Desk & Verification Logs |
| **Student (Paid)** | `student-paid` *(or `680377`)* | `student-demo-123` | View Transport Status (Eligible) |
| **Student (Pending)** | `student-pending` *(or `680378`)* | `student-demo-123` | View Transport Status (Fee Pending) |
| **Staff Passenger** | `staff-stf001` *(or `80000001`)* | `staff-demo-123` | View Daily Transport Rate & Boarding History |

---

## 📷 QR Code Specifications

- **Student QR Code:** 6-digit numeric roll number (e.g., `680377`, `680378`).
- **Staff QR Code:** 8-digit numeric staff barcode/ID (e.g., `80000001` to `80000005`) or `STF` code.
- **Payload formats supported:** Plain text, JSON payload `{"rollNumber":"680377"}`, student portal URLs, and raw codes.
- **Screen & Glare Compensation:** Powered by multi-threshold sweep (`jsQR`) with 360° rotation invariance.

---

## 💻 Local Quick Start

```powershell
# 1. Install dependencies
npm.cmd install

# 2. Start server
npm.cmd start

# 3. Open in browser
Start-Process "http://localhost:3000"
```
