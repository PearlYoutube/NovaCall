require("dotenv").config()

const fs = require("fs")
const path = require("path")
const http = require("http")
const express = require("express")
const cors = require("cors")
const bcrypt = require("bcryptjs")
const jwt = require("jsonwebtoken")
const nodemailer = require("nodemailer")
const { Server } = require("socket.io")
const { v4: uuid } = require("uuid")
const OpenAI = require("openai")

const app = express()
const server = http.createServer(app)
const io = new Server(server, { cors: { origin: "*" } })

app.use(cors())
app.use(express.json())

const DB_PATH = path.join(__dirname, "data", "db.json")

function db() {
  return JSON.parse(fs.readFileSync(DB_PATH, "utf8"))
}

function save(data) {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2))
}

const openai = process.env.OPENAI_API_KEY
  ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  : null

const mailer = process.env.EMAIL_USER && process.env.EMAIL_PASS
  ? nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS
      }
    })
  : null

function makeCode() {
  return Math.floor(100000 + Math.random() * 900000).toString()
}

async function sendCode(email, subject, code) {
  if (!mailer) {
    console.log("EMAIL CODE FOR", email, "=", code)
    return
  }

  await mailer.sendMail({
    from: process.env.EMAIL_USER,
    to: email,
    subject,
    text: `Your NovaCall code is: ${code}`
  })
}

function tokenFor(user) {
  return jwt.sign(
    { id: user.id, email: user.email, username: user.username },
    process.env.JWT_SECRET || "secret",
    { expiresIn: "7d" }
  )
}

function auth(req, res, next) {
  try {
    const header = req.headers.authorization || ""
    const token = header.replace("Bearer ", "")
    req.user = jwt.verify(token, process.env.JWT_SECRET || "secret")
    next()
  } catch {
    res.status(401).json({ error: "Not logged in" })
  }
}

app.get("/", (req, res) => {
  res.json({ app: "NovaCall", status: "running" })
})

app.post("/api/auth/signup", async (req, res) => {
  const { email, username, password } = req.body
  const data = db()

  if (!email || !username || !password) return res.status(400).json({ error: "Missing fields" })
  if (data.users.find(u => u.email === email)) return res.status(400).json({ error: "Email already used" })
  if (data.users.find(u => u.username === username)) return res.status(400).json({ error: "Username already used" })

  const code = makeCode()

  const user = {
    id: uuid(),
    email,
    username,
    passwordHash: await bcrypt.hash(password, 10),
    verified: false,
    verifyCode: code,
    loginCode: null,
    resetCode: null,
    friends: [],
    createdAt: new Date().toISOString()
  }

  data.users.push(user)
  save(data)

  await sendCode(email, "NovaCall Email Verification", code)

  res.json({ success: true, demoCode: mailer ? undefined : code })
})

app.post("/api/auth/verify-email", (req, res) => {
  const { email, code } = req.body
  const data = db()
  const user = data.users.find(u => u.email === email)

  if (!user) return res.status(404).json({ error: "User not found" })
  if (user.verifyCode !== code) return res.status(400).json({ error: "Wrong code" })

  user.verified = true
  user.verifyCode = null
  save(data)

  res.json({ success: true })
})

app.post("/api/auth/login/start", async (req, res) => {
  const { email, password } = req.body
  const data = db()
  const user = data.users.find(u => u.email === email)

  if (!user) return res.status(404).json({ error: "User not found" })
  if (!user.verified) return res.status(403).json({ error: "Email not verified" })

  const ok = await bcrypt.compare(password, user.passwordHash)
  if (!ok) return res.status(400).json({ error: "Wrong password" })

  const code = makeCode()
  user.loginCode = code
  save(data)

  await sendCode(email, "NovaCall Login Code", code)

  res.json({ success: true, demoCode: mailer ? undefined : code })
})

app.post("/api/auth/login/check", (req, res) => {
  const { email, code } = req.body
  const data = db()
  const user = data.users.find(u => u.email === email)

  if (!user) return res.status(404).json({ error: "User not found" })
  if (user.loginCode !== code) return res.status(400).json({ error: "Wrong code" })

  user.loginCode = null
  save(data)

  res.json({
    token: tokenFor(user),
    user: { id: user.id, email: user.email, username: user.username }
  })
})

app.post("/api/auth/reset/start", async (req, res) => {
  const { email } = req.body
  const data = db()
  const user = data.users.find(u => u.email === email)

  if (!user) return res.status(404).json({ error: "User not found" })

  const code = makeCode()
  user.resetCode = code
  save(data)

  await sendCode(email, "NovaCall Password Reset", code)

  res.json({ success: true, demoCode: mailer ? undefined : code })
})

app.post("/api/auth/reset/check", async (req, res) => {
  const { email, code, newPassword } = req.body
  const data = db()
  const user = data.users.find(u => u.email === email)

  if (!user) return res.status(404).json({ error: "User not found" })
  if (user.resetCode !== code) return res.status(400).json({ error: "Wrong code" })

  user.passwordHash = await bcrypt.hash(newPassword, 10)
  user.resetCode = null
  save(data)

  res.json({ success: true })
})

app.get("/api/me", auth, (req, res) => {
  const data = db()
  const user = data.users.find(u => u.id === req.user.id)
  res.json({
    id: user.id,
    email: user.email,
    username: user.username,
    friends: user.friends
  })
})

app.post("/api/friends/request", auth, (req, res) => {
  const { username } = req.body
  const data = db()
  const to = data.users.find(u => u.username === username)
  const from = data.users.find(u => u.id === req.user.id)

  if (!to) return res.status(404).json({ error: "User not found" })
  if (to.id === from.id) return res.status(400).json({ error: "Cannot add yourself" })

  const exists = data.friendRequests.find(r => r.from === from.id && r.to === to.id)
  if (!exists) data.friendRequests.push({ id: uuid(), from: from.id, to: to.id })

  save(data)
  res.json({ success: true })
})

app.get("/api/friends/requests", auth, (req, res) => {
  const data = db()
  const requests = data.friendRequests
    .filter(r => r.to === req.user.id)
    .map(r => ({
      id: r.id,
      from: data.users.find(u => u.id === r.from)?.username || "unknown"
    }))

  res.json(requests)
})

app.post("/api/friends/accept", auth, (req, res) => {
  const { requestId } = req.body
  const data = db()
  const request = data.friendRequests.find(r => r.id === requestId && r.to === req.user.id)

  if (!request) return res.status(404).json({ error: "Request not found" })

  const from = data.users.find(u => u.id === request.from)
  const to = data.users.find(u => u.id === request.to)

  if (!from.friends.includes(to.id)) from.friends.push(to.id)
  if (!to.friends.includes(from.id)) to.friends.push(from.id)

  data.friendRequests = data.friendRequests.filter(r => r.id !== requestId)
  save(data)

  res.json({ success: true })
})

app.get("/api/friends", auth, (req, res) => {
  const data = db()
  const user = data.users.find(u => u.id === req.user.id)
  const friends = user.friends.map(id => {
    const f = data.users.find(u => u.id === id)
    return { id: f.id, username: f.username, email: f.email }
  })

  res.json(friends)
})

app.post("/api/servers", auth, (req, res) => {
  const { name } = req.body
  const data = db()

  const serverObj = {
    id: uuid(),
    name,
    ownerId: req.user.id,
    members: [req.user.id],
    channels: [{ id: uuid(), name: "general" }],
    createdAt: new Date().toISOString()
  }

  data.servers.push(serverObj)
  save(data)

  res.json(serverObj)
})

app.get("/api/servers", auth, (req, res) => {
  const data = db()
  res.json(data.servers.filter(s => s.members.includes(req.user.id)))
})

app.post("/api/servers/join", auth, (req, res) => {
  const { serverId } = req.body
  const data = db()
  const serverObj = data.servers.find(s => s.id === serverId)

  if (!serverObj) return res.status(404).json({ error: "Server not found" })
  if (!serverObj.members.includes(req.user.id)) serverObj.members.push(req.user.id)

  save(data)
  res.json(serverObj)
})

app.get("/api/servers/:serverId/messages", auth, (req, res) => {
  const data = db()
  res.json(data.messages.filter(m => m.serverId === req.params.serverId))
})

app.post("/api/servers/:serverId/activity", auth, (req, res) => {
  const { type, url } = req.body
  const data = db()

  const activity = {
    id: uuid(),
    serverId: req.params.serverId,
    type,
    url,
    startedBy: req.user.username,
    startedAt: new Date().toISOString()
  }

  data.activities = data.activities.filter(a => a.serverId !== req.params.serverId)
  data.activities.push(activity)
  save(data)

  io.to(req.params.serverId).emit("activity_started", activity)

  res.json(activity)
})

app.get("/api/servers/:serverId/activity", auth, (req, res) => {
  const data = db()
  res.json(data.activities.find(a => a.serverId === req.params.serverId) || null)
})

app.post("/api/ai", auth, async (req, res) => {
  const { message } = req.body

  if (!openai) {
    return res.json({ reply: "AI not connected. Add OPENAI_API_KEY in server/.env" })
  }

  const response = await openai.chat.completions.create({
    model: "gpt-4.1-mini",
    messages: [
      { role: "system", content: "You are Nova AI, a helpful assistant inside a Discord-style chat app." },
      { role: "user", content: message }
    ]
  })

  res.json({ reply: response.choices[0].message.content })
})

io.use((socket, next) => {
  try {
    const token = socket.handshake.auth.token
    socket.user = jwt.verify(token, process.env.JWT_SECRET || "secret")
    next()
  } catch {
    next(new Error("Auth failed"))
  }
})

io.on("connection", socket => {
  console.log("connected", socket.user.username)

  socket.on("join_server", serverId => {
    socket.join(serverId)
  })

  socket.on("send_message", data => {
    const all = db()

    const msg = {
      id: uuid(),
      serverId: data.serverId,
      channelId: data.channelId || "general",
      from: socket.user.username,
      fromId: socket.user.id,
      text: data.text,
      createdAt: new Date().toISOString()
    }

    all.messages.push(msg)
    save(all)

    io.to(data.serverId).emit("receive_message", msg)
  })

  socket.on("join_call", ({ roomId }) => {
    socket.join(roomId)
    socket.to(roomId).emit("user_joined_call", { socketId: socket.id, username: socket.user.username })
  })

  socket.on("webrtc_offer", ({ roomId, offer }) => {
    socket.to(roomId).emit("webrtc_offer", { offer, from: socket.id })
  })

  socket.on("webrtc_answer", ({ roomId, answer }) => {
    socket.to(roomId).emit("webrtc_answer", { answer, from: socket.id })
  })

  socket.on("webrtc_ice", ({ roomId, candidate }) => {
    socket.to(roomId).emit("webrtc_ice", { candidate, from: socket.id })
  })

  socket.on("leave_call", ({ roomId }) => {
    socket.leave(roomId)
    socket.to(roomId).emit("user_left_call", { socketId: socket.id })
  })
})

const PORT = process.env.PORT || 5000
server.listen(PORT, () => console.log(`NovaCall server running on http://localhost:${PORT}`))
