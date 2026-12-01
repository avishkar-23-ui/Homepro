import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import mysql from "mysql2/promise";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

dotenv.config();
const app = express();
app.use(cors({ origin: process.env.CLIENT_URL || "http://localhost:5173" }));
app.use(express.json());

const pool = mysql.createPool({
  host: process.env.DB_HOST || "localhost",
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "homepro",
  waitForConnections: true,
  connectionLimit: 10
});

const sign = (u) => jwt.sign({ id: u.id, name: u.name, role: u.role }, process.env.JWT_SECRET || "dev_only_change_me", { expiresIn: "7d" });
async function auth(req,res,next) {
  try {
    const token = (req.headers.authorization || "").replace(/^Bearer\s+/i,"");
    if (!token) return res.status(401).json({message:"Please login"});
    req.user = jwt.verify(token, process.env.JWT_SECRET || "dev_only_change_me");
    next();
  } catch { return res.status(401).json({message:"Session expired. Login again."}); }
}
const allow = (...roles) => (req,res,next) => roles.includes(req.user.role) ? next() : res.status(403).json({message:"Not allowed"});

app.get("/api/health", async (_req,res) => {
  try { await pool.query("SELECT 1"); res.json({ok:true, database:"connected"}); }
  catch(e) { res.status(500).json({ok:false, message:"Database connection failed", detail:e.message}); }
});

app.post("/api/auth/register", async (req,res) => {
  try {
    const {name,email,password,phone,role="customer",serviceType="Home Cleaning"} = req.body;
    if (!name || !email || !password || password.length < 8) return res.status(400).json({message:"Name, email and password (8+ characters) are required"});
    if (!["customer","worker"].includes(role)) return res.status(400).json({message:"Invalid role"});
    const hash = await bcrypt.hash(password,12);
    const [r] = await pool.execute("INSERT INTO users(name,email,phone,password_hash,role) VALUES(?,?,?,?,?)",[name,email.toLowerCase(),phone || null,hash,role]);
    if (role === "worker") await pool.execute("INSERT INTO worker_profiles(user_id,service_type) VALUES(?,?)",[r.insertId,serviceType]);
    const user = {id:r.insertId,name,email,role};
    res.status(201).json({token:sign(user),user});
  } catch(e) { res.status(400).json({message:e.code==="ER_DUP_ENTRY"?"Email already registered":e.message}); }
});

app.post("/api/auth/login", async (req,res) => {
  try {
    const [rows] = await pool.execute("SELECT * FROM users WHERE email=?",[String(req.body.email||"").toLowerCase()]);
    if (!rows.length || !(await bcrypt.compare(req.body.password || "",rows[0].password_hash))) return res.status(401).json({message:"Invalid email or password"});
    const u=rows[0], user={id:u.id,name:u.name,email:u.email,role:u.role};
    res.json({token:sign(user),user});
  } catch(e) { res.status(500).json({message:e.message}); }
});

app.get("/api/services", async (_req,res) => {
  try { const [rows]=await pool.query("SELECT id,name,description,price FROM services WHERE active=1 ORDER BY id"); res.json(rows); }
  catch(e) { res.status(500).json({message:e.message}); }
});

app.post("/api/bookings",auth,allow("customer"),async(req,res)=>{
  try {
    const {serviceId,address,scheduledAt,notes=""}=req.body;
    if(!serviceId||!address||!scheduledAt) return res.status(400).json({message:"Service, address and schedule are required"});
    const [r]=await pool.execute("INSERT INTO bookings(customer_id,service_id,address,scheduled_at,notes) VALUES(?,?,?,?,?)",[req.user.id,serviceId,address,scheduledAt,notes]);
    res.status(201).json({id:r.insertId,message:"Booking created"});
  } catch(e){res.status(500).json({message:e.message});}
});

app.get("/api/bookings/mine",auth,async(req,res)=>{
  try {
    let sql,params;
    if(req.user.role==="customer"){
      sql=`SELECT b.*,s.name service_name,u.name worker_name,wp.latitude,wp.longitude,wp.last_location_at FROM bookings b JOIN services s ON s.id=b.service_id LEFT JOIN users u ON u.id=b.worker_id LEFT JOIN worker_profiles wp ON wp.user_id=b.worker_id WHERE b.customer_id=? ORDER BY b.created_at DESC`;
      params=[req.user.id];
    } else if(req.user.role==="worker"){
      sql=`SELECT b.*,s.name service_name,u.name customer_name FROM bookings b JOIN services s ON s.id=b.service_id JOIN users u ON u.id=b.customer_id WHERE b.worker_id=? ORDER BY b.created_at DESC`;
      params=[req.user.id];
    } else {
      sql=`SELECT b.*,s.name service_name,u.name customer_name,w.name worker_name FROM bookings b JOIN services s ON s.id=b.service_id JOIN users u ON u.id=b.customer_id LEFT JOIN users w ON w.id=b.worker_id ORDER BY b.created_at DESC`;
      params=[];
    }
    const [rows]=await pool.execute(sql,params); res.json(rows);
  }catch(e){res.status(500).json({message:e.message});}
});

app.get("/api/jobs/open",auth,allow("worker"),async(req,res)=>{
  try {
    const [rows]=await pool.execute(
      `SELECT b.*,s.name service_name,s.price,u.name customer_name FROM bookings b JOIN services s ON s.id=b.service_id JOIN users u ON u.id=b.customer_id WHERE b.status='open' ORDER BY b.created_at ASC`);
    res.json(rows);
  }catch(e){res.status(500).json({message:e.message});}
});

app.post("/api/jobs/:id/accept",auth,allow("worker"),async(req,res)=>{
  const conn=await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [r]=await conn.execute("UPDATE bookings SET worker_id=?,status='accepted' WHERE id=? AND status='open' AND worker_id IS NULL",[req.user.id,req.params.id]);
    if(r.affectedRows!==1){await conn.rollback();return res.status(409).json({message:"This job has already been accepted by another worker"});}
    await conn.execute("INSERT INTO job_acceptance(booking_id,worker_id) VALUES(?,?)",[req.params.id,req.user.id]);
    await conn.commit(); res.json({message:"Job accepted"});
  }catch(e){await conn.rollback();res.status(500).json({message:e.message});}
  finally{conn.release();}
});

app.post("/api/workers/availability",auth,allow("worker"),async(req,res)=>{
  try { await pool.execute("UPDATE worker_profiles SET is_online=? WHERE user_id=?",[!!req.body.online,req.user.id]); res.json({online:!!req.body.online}); }
  catch(e){res.status(500).json({message:e.message});}
});

app.post("/api/workers/location",auth,allow("worker"),async(req,res)=>{
  try {
    const {latitude,longitude}=req.body;
    if(!Number.isFinite(latitude)||!Number.isFinite(longitude)) return res.status(400).json({message:"Valid coordinates required"});
    await pool.execute("UPDATE worker_profiles SET latitude=?,longitude=?,last_location_at=NOW() WHERE user_id=?",[latitude,longitude,req.user.id]);
    res.json({ok:true});
  }catch(e){res.status(500).json({message:e.message});}
});

app.patch("/api/bookings/:id/status",auth,allow("worker","admin"),async(req,res)=>{
  const allowed=["in_progress","completed","cancelled"];
  if(!allowed.includes(req.body.status)) return res.status(400).json({message:"Invalid status"});
  try {
    const [r]=req.user.role==="admin"
      ? await pool.execute("UPDATE bookings SET status=? WHERE id=?",[req.body.status,req.params.id])
      : await pool.execute("UPDATE bookings SET status=? WHERE id=? AND worker_id=?",[req.body.status,req.params.id,req.user.id]);
    if(!r.affectedRows)return res.status(404).json({message:"Booking not found"});
    res.json({message:"Status updated"});
  }catch(e){res.status(500).json({message:e.message});}
});

app.get("/api/admin/overview",auth,allow("admin"),async(_req,res)=>{
  try{
    const [[users]]=await pool.query("SELECT COUNT(*) total FROM users");
    const [[workers]]=await pool.query("SELECT COUNT(*) total FROM users WHERE role='worker'");
    const [[bookings]]=await pool.query("SELECT COUNT(*) total FROM bookings");
    const [[open]]=await pool.query("SELECT COUNT(*) total FROM bookings WHERE status='open'");
    const [latest]=await pool.query("SELECT b.id,b.status,b.address,s.name service_name,u.name customer_name FROM bookings b JOIN services s ON s.id=b.service_id JOIN users u ON u.id=b.customer_id ORDER BY b.created_at DESC LIMIT 12");
    res.json({users:users.total,workers:workers.total,bookings:bookings.total,open:open.total,latest});
  }catch(e){res.status(500).json({message:e.message});}
});

const port=process.env.PORT||5000;
app.listen(port,()=>console.log(`HOME PRO API running at http://localhost:${port}`));
