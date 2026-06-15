const express = require("express");
const mysql = require("mysql2");
const cors = require("cors");

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cors());

const db = mysql.createPool({
  host: process.env.DB_HOST || "localhost",
  user: process.env.DB_USER || "Aditya",
  password: process.env.DB_PASSWORD || "aadi@sql1",
  database: process.env.DB_NAME || "bus_tracking",
  port: process.env.DB_PORT || 3306,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

// Create tables on startup
db.getConnection((err, connection) => {
  if (err) {
    console.error("❌ MySQL Connection Failed:", err.message);
    process.exit(1);
  }
  console.log("✅ MySQL Connected...");

  // Create buses table
  connection.query(`
    CREATE TABLE IF NOT EXISTS buses (
      id INT AUTO_INCREMENT PRIMARY KEY,
      bus_number VARCHAR(20) NOT NULL UNIQUE,
      driver_name VARCHAR(100),
      route_name VARCHAR(100),
      from_location VARCHAR(100),
      to_location VARCHAR(100),
      status ENUM('active', 'inactive', 'maintenance') DEFAULT 'active',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `, (err) => {
    if (err) { console.error("❌ buses table error:", err.message); return; }
    console.log("✅ buses table ready");
  });

  // Create bus_location table with bus_id
  connection.query(`
    CREATE TABLE IF NOT EXISTS bus_location (
      id INT AUTO_INCREMENT PRIMARY KEY,
      bus_id INT NOT NULL,
      lat DOUBLE NOT NULL,
      lng DOUBLE NOT NULL,
      speed DOUBLE DEFAULT 0,
      time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (bus_id) REFERENCES buses(id) ON DELETE CASCADE
    )
  `, (err) => {
    if (err) { console.error("❌ bus_location table error:", err.message); return; }
    console.log("✅ bus_location table ready");
  });

  // Seed sample buses if none exist
  connection.query("SELECT COUNT(*) as count FROM buses", (err, result) => {
    if (err || result[0].count > 0) { connection.release(); return; }
    const sampleBuses = [
      ["UP-32-AB-1001", "Ramesh Kumar",   "Route 1", "Charbagh",   "Hazratganj"],
      ["UP-32-AB-1002", "Suresh Singh",   "Route 2", "Alambagh",   "Gomti Nagar"],
      ["UP-32-AB-1003", "Manoj Verma",    "Route 3", "Amausi",     "Indira Nagar"],
      ["UP-32-AB-1004", "Anil Sharma",    "Route 4", "Kaiserbagh", "Vikas Nagar"],
      ["UP-32-AB-1005", "Deepak Yadav",   "Route 5", "Chinhat",    "Hazratganj"],
      ["UP-32-AB-1006", "Vijay Tiwari",   "Route 6", "Sitapur Rd", "Chowk"],
    ];
    const sql = "INSERT INTO buses (bus_number, driver_name, route_name, from_location, to_location) VALUES ?";
    connection.query(sql, [sampleBuses], (err) => {
      if (err) { console.error("❌ Seed error:", err.message); }
      else { console.log("✅ Sample buses seeded"); }

      // Seed initial locations for each bus around Lucknow
      const locations = [
        [1, 26.8390, 80.9230],
        [2, 26.8200, 80.9100],
        [3, 26.8550, 80.9500],
        [4, 26.8467, 80.9462],
        [5, 26.8700, 80.9600],
        [6, 26.8300, 80.9350],
      ];
      const locSql = "INSERT INTO bus_location (bus_id, lat, lng) VALUES ?";
      connection.query(locSql, [locations], (err) => {
        connection.release();
        if (err) console.error("❌ Location seed error:", err.message);
        else console.log("✅ Initial locations seeded");
      });
    });
  });
});

// ─── ROUTES ────────────────────────────────────────────────────────────────

// GET all buses with their latest location
app.get("/buses", (req, res) => {
  const sql = `
    SELECT b.id, b.bus_number, b.driver_name, b.route_name,
           b.from_location, b.to_location, b.status,
           bl.lat, bl.lng, bl.speed, bl.time
    FROM buses b
    LEFT JOIN bus_location bl ON bl.id = (
      SELECT id FROM bus_location
      WHERE bus_id = b.id
      ORDER BY time DESC LIMIT 1
    )
    ORDER BY b.id
  `;
  db.query(sql, (err, result) => {
    if (err) return res.status(500).json({ error: "Database error" });
    res.json(result);
  });
});

// GET single bus by id
app.get("/buses/:id", (req, res) => {
  const sql = `
    SELECT b.*, bl.lat, bl.lng, bl.speed, bl.time
    FROM buses b
    LEFT JOIN bus_location bl ON bl.id = (
      SELECT id FROM bus_location WHERE bus_id = b.id ORDER BY time DESC LIMIT 1
    )
    WHERE b.id = ?
  `;
  db.query(sql, [req.params.id], (err, result) => {
    if (err) return res.status(500).json({ error: "Database error" });
    if (result.length === 0) return res.status(404).json({ error: "Bus not found" });
    res.json(result[0]);
  });
});

// GET location history for a bus
app.get("/buses/:id/history", (req, res) => {
  const limit = parseInt(req.query.limit) || 20;
  db.query(
    "SELECT lat, lng, speed, time FROM bus_location WHERE bus_id = ? ORDER BY time DESC LIMIT ?",
    [req.params.id, limit],
    (err, result) => {
      if (err) return res.status(500).json({ error: "Database error" });
      res.json(result);
    }
  );
});

// POST update location for a bus
app.post("/updateLocation", (req, res) => {
  const { bus_id, lat, lng, speed } = req.body;
  const parsedLat = parseFloat(lat);
  const parsedLng = parseFloat(lng);

  if (!bus_id || isNaN(parsedLat) || isNaN(parsedLng)) {
    return res.status(400).json({ error: "Invalid data. Provide bus_id, lat, lng" });
  }
  if (parsedLat < -90 || parsedLat > 90 || parsedLng < -180 || parsedLng > 180) {
    return res.status(400).json({ error: "Coordinates out of range" });
  }

  db.query(
    "INSERT INTO bus_location (bus_id, lat, lng, speed) VALUES (?, ?, ?, ?)",
    [bus_id, parsedLat, parsedLng, parseFloat(speed) || 0],
    (err) => {
      if (err) return res.status(500).json({ error: "Failed to update location" });
      res.json({ success: true, message: "✅ Location Updated" });
    }
  );
});

// POST add a new bus
app.post("/buses", (req, res) => {
  const { bus_number, driver_name, route_name, from_location, to_location } = req.body;
  if (!bus_number || !from_location || !to_location) {
    return res.status(400).json({ error: "bus_number, from_location, to_location are required" });
  }
  db.query(
    "INSERT INTO buses (bus_number, driver_name, route_name, from_location, to_location) VALUES (?, ?, ?, ?, ?)",
    [bus_number, driver_name, route_name, from_location, to_location],
    (err, result) => {
      if (err) {
        if (err.code === "ER_DUP_ENTRY") return res.status(409).json({ error: "Bus number already exists" });
        return res.status(500).json({ error: "Failed to add bus" });
      }
      res.json({ success: true, bus_id: result.insertId });
    }
  );
});

// PATCH update bus status
app.patch("/buses/:id/status", (req, res) => {
  const { status } = req.body;
  if (!["active", "inactive", "maintenance"].includes(status)) {
    return res.status(400).json({ error: "Invalid status" });
  }
  db.query("UPDATE buses SET status = ? WHERE id = ?", [status, req.params.id], (err) => {
    if (err) return res.status(500).json({ error: "Failed to update status" });
    res.json({ success: true });
  });
});

// 404 handler
app.use((req, res) => res.status(404).json({ error: "Route not found" }));

// Global error handler
app.use((err, req, res, next) => {
  console.error("Unhandled error:", err);
  res.status(500).json({ error: "Internal server error" });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));
