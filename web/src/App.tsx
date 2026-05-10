import { useEffect, useRef, useState } from "react"
import axios from "axios"
import { io, Socket } from "socket.io-client"
import { Bot, Check, Copy, Mail, Mic, Phone, Plus, RefreshCcw, Send, UserPlus, Users, Video } from "lucide-react"

const SERVER = "http://localhost:5000"

type User = { id: string; email: string; username: string }
type ServerObj = { id: string; name: string; channels: { id: string; name: string }[] }
type Msg = { id: string; from: string; text: string; createdAt: string }
type FriendRequest = { id: string; from: string }
type Activity = { id: string; type: string; url: string; startedBy: string }

export default function App() {
  const [token, setToken] = useState(localStorage.getItem("token") || "")
  const [user, setUser] = useState<User | null>(null)
  const [mode, setMode] = useState<"login" | "signup" | "verify" | "loginCode" | "reset">("login")
  const [email, setEmail] = useState("")
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [code, setCode] = useState("")
  const [newPass, setNewPass] = useState("")
  const [demoCode, setDemoCode] = useState("")
  const [error, setError] = useState("")

  const [socket, setSocket] = useState<Socket | null>(null)
  const [servers, setServers] = useState<ServerObj[]>([])
  const [activeServer, setActiveServer] = useState<ServerObj | null>(null)
  const [messages, setMessages] = useState<Msg[]>([])
  const [text, setText] = useState("")
  const [serverName, setServerName] = useState("")
  const [joinServerId, setJoinServerId] = useState("")

  const [friendName, setFriendName] = useState("")
  const [friends, setFriends] = useState<any[]>([])
  const [friendRequests, setFriendRequests] = useState<FriendRequest[]>([])

  const [aiText, setAiText] = useState("")
  const [aiReply, setAiReply] = useState("")

  const [activityType, setActivityType] = useState("youtube")
  const [activityUrl, setActivityUrl] = useState("")
  const [activity, setActivity] = useState<Activity | null>(null)

  const [callOn, setCallOn] = useState(false)
  const localVideo = useRef<HTMLVideoElement | null>(null)
  const remoteVideo = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const pcRef = useRef<RTCPeerConnection | null>(null)

  const api = axios.create({
    baseURL: SERVER,
    headers: { Authorization: `Bearer ${token}` }
  })

  useEffect(() => {
    if (token) loadMe()
  }, [])

  useEffect(() => {
    if (!token || !user) return

    const s = io(SERVER, { auth: { token } })
    setSocket(s)

    s.on("receive_message", msg => {
      setMessages(prev => [...prev, msg])
    })

    s.on("activity_started", a => setActivity(a))

    s.on("user_joined_call", async () => {
      await makeOffer(s)
    })

    s.on("webrtc_offer", async ({ offer }) => {
      await handleOffer(s, offer)
    })

    s.on("webrtc_answer", async ({ answer }) => {
      await pcRef.current?.setRemoteDescription(answer)
    })

    s.on("webrtc_ice", async ({ candidate }) => {
      if (candidate) await pcRef.current?.addIceCandidate(candidate)
    })

    return () => {
      s.disconnect()
    }
  }, [token, user])

  async function loadMe() {
    try {
      const res = await api.get("/api/me")
      setUser(res.data)
      await loadServers()
      await loadFriends()
    } catch {
      logout()
    }
  }

  async function loadServers() {
    const res = await api.get("/api/servers")
    setServers(res.data)
    if (res.data[0] && !activeServer) selectServer(res.data[0])
  }

  async function loadFriends() {
    const f = await api.get("/api/friends")
    const r = await api.get("/api/friends/requests")
    setFriends(f.data)
    setFriendRequests(r.data)
  }

  async function signup() {
    setError("")
    const res = await axios.post(`${SERVER}/api/auth/signup`, { email, username, password })
    setDemoCode(res.data.demoCode || "")
    setMode("verify")
  }

  async function verifyEmail() {
    await axios.post(`${SERVER}/api/auth/verify-email`, { email, code })
    setMode("login")
    setCode("")
  }

  async function loginStart() {
    setError("")
    const res = await axios.post(`${SERVER}/api/auth/login/start`, { email, password })
    setDemoCode(res.data.demoCode || "")
    setMode("loginCode")
  }

  async function loginCheck() {
    const res = await axios.post(`${SERVER}/api/auth/login/check`, { email, code })
    localStorage.setItem("token", res.data.token)
    setToken(res.data.token)
    setUser(res.data.user)
    setCode("")
  }

  async function resetStart() {
    const res = await axios.post(`${SERVER}/api/auth/reset/start`, { email })
    setDemoCode(res.data.demoCode || "")
  }

  async function resetCheck() {
    await axios.post(`${SERVER}/api/auth/reset/check`, { email, code, newPassword: newPass })
    setMode("login")
  }

  function logout() {
    localStorage.removeItem("token")
    setToken("")
    setUser(null)
  }

  async function createServer() {
    const res = await api.post("/api/servers", { name: serverName })
    setServers(prev => [...prev, res.data])
    setServerName("")
    selectServer(res.data)
  }

  async function joinServer() {
    const res = await api.post("/api/servers/join", { serverId: joinServerId })
    setServers(prev => [...prev.filter(s => s.id !== res.data.id), res.data])
    setJoinServerId("")
  }

  async function selectServer(s: ServerObj) {
    setActiveServer(s)
    socket?.emit("join_server", s.id)
    const m = await api.get(`/api/servers/${s.id}/messages`)
    setMessages(m.data)
    const a = await api.get(`/api/servers/${s.id}/activity`)
    setActivity(a.data)
  }

  function sendMessage() {
    if (!text.trim() || !activeServer || !socket) return

    socket.emit("send_message", {
      serverId: activeServer.id,
      channelId: activeServer.channels[0].id,
      text
    })

    setText("")
  }

  async function addFriend() {
    await api.post("/api/friends/request", { username: friendName })
    setFriendName("")
  }

  async function acceptFriend(id: string) {
    await api.post("/api/friends/accept", { requestId: id })
    await loadFriends()
  }

  async function askAI() {
    const res = await api.post("/api/ai", { message: aiText })
    setAiReply(res.data.reply)
  }

  async function startActivity() {
    if (!activeServer) return
    const res = await api.post(`/api/servers/${activeServer.id}/activity`, {
      type: activityType,
      url: activityUrl
    })
    setActivity(res.data)
  }

  function youtubeEmbed(url: string) {
    const match = url.match(/(?:v=|youtu\.be\/)([^&]+)/)
    return match ? `https://www.youtube.com/embed/${match[1]}` : url
  }

  async function setupCall() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true })
    streamRef.current = stream
    if (localVideo.current) localVideo.current.srcObject = stream

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }]
    })

    pcRef.current = pc
    stream.getTracks().forEach(track => pc.addTrack(track, stream))

    pc.ontrack = e => {
      if (remoteVideo.current) remoteVideo.current.srcObject = e.streams[0]
    }

    pc.onicecandidate = e => {
      if (e.candidate && socket && activeServer) {
        socket.emit("webrtc_ice", {
          roomId: activeServer.id,
          candidate: e.candidate
        })
      }
    }

    setCallOn(true)
  }

  async function startCall() {
    if (!socket || !activeServer) return
    await setupCall()
    socket.emit("join_call", { roomId: activeServer.id })
  }

  async function makeOffer(s: Socket) {
    if (!pcRef.current || !activeServer) return
    const offer = await pcRef.current.createOffer()
    await pcRef.current.setLocalDescription(offer)
    s.emit("webrtc_offer", { roomId: activeServer.id, offer })
  }

  async function handleOffer(s: Socket, offer: RTCSessionDescriptionInit) {
    if (!activeServer) return
    if (!pcRef.current) await setupCall()

    await pcRef.current?.setRemoteDescription(offer)
    const answer = await pcRef.current?.createAnswer()
    await pcRef.current?.setLocalDescription(answer)

    s.emit("webrtc_answer", {
      roomId: activeServer.id,
      answer
    })
  }

  function endCall() {
    streamRef.current?.getTracks().forEach(t => t.stop())
    pcRef.current?.close()
    streamRef.current = null
    pcRef.current = null
    setCallOn(false)
    if (localVideo.current) localVideo.current.srcObject = null
    if (remoteVideo.current) remoteVideo.current.srcObject = null
  }

  if (!user) {
    return (
      <div className="login">
        <h1>NovaCall</h1>
        <p>Windows web Discord-style app</p>

        {error && <b className="err">{error}</b>}
        {demoCode && <p className="code">Demo/email code: {demoCode}</p>}

        {mode === "signup" && (
          <>
            <input placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} />
            <input placeholder="Username" value={username} onChange={e => setUsername(e.target.value)} />
            <input placeholder="Password" type="password" value={password} onChange={e => setPassword(e.target.value)} />
            <button onClick={signup}><Mail size={16}/> Sign up</button>
            <button onClick={() => setMode("login")}>Already have account</button>
          </>
        )}

        {mode === "verify" && (
          <>
            <input placeholder="Verification code" value={code} onChange={e => setCode(e.target.value)} />
            <button onClick={verifyEmail}><Check size={16}/> Verify Email</button>
          </>
        )}

        {mode === "login" && (
          <>
            <input placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} />
            <input placeholder="Password" type="password" value={password} onChange={e => setPassword(e.target.value)} />
            <button onClick={loginStart}>Login + Email 2FA</button>
            <button onClick={() => setMode("signup")}>Create account</button>
            <button onClick={() => setMode("reset")}>Reset password</button>
          </>
        )}

        {mode === "loginCode" && (
          <>
            <input placeholder="Login 2FA code" value={code} onChange={e => setCode(e.target.value)} />
            <button onClick={loginCheck}>Confirm Login</button>
          </>
        )}

        {mode === "reset" && (
          <>
            <input placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} />
            <button onClick={resetStart}>Send reset code</button>
            <input placeholder="Code" value={code} onChange={e => setCode(e.target.value)} />
            <input placeholder="New password" type="password" value={newPass} onChange={e => setNewPass(e.target.value)} />
            <button onClick={resetCheck}>Reset Password</button>
            <button onClick={() => setMode("login")}>Back</button>
          </>
        )}
      </div>
    )
  }

  return (
    <div className="app">
      <aside>
        <h2>NovaCall</h2>
        <p>@{user.username}</p>
        <button onClick={logout}>Logout</button>

        <h3>Servers</h3>
        {servers.map(s => (
          <button key={s.id} onClick={() => selectServer(s)}># {s.name}</button>
        ))}

        <input placeholder="Server name" value={serverName} onChange={e => setServerName(e.target.value)} />
        <button onClick={createServer}><Plus size={15}/> Create</button>

        <input placeholder="Join server ID" value={joinServerId} onChange={e => setJoinServerId(e.target.value)} />
        <button onClick={joinServer}>Join</button>

        {activeServer && (
          <button onClick={() => navigator.clipboard.writeText(activeServer.id)}>
            <Copy size={15}/> Copy Server ID
          </button>
        )}
      </aside>

      <main>
        <header>
          <h2>{activeServer ? `# ${activeServer.name}` : "No server"}</h2>
          <div>
            <button onClick={loadFriends}><RefreshCcw size={15}/> Refresh</button>
            {!callOn ? <button onClick={startCall}><Phone size={15}/> Call</button> : <button className="danger" onClick={endCall}>End</button>}
          </div>
        </header>

        <section>
          <div className="chat">
            <div className="messages">
              {messages.map(m => (
                <div className="msg" key={m.id}>
                  <b>{m.from}</b>
                  <p>{m.text}</p>
                </div>
              ))}
            </div>

            <div className="inputRow">
              <input value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === "Enter" && sendMessage()} placeholder="Message..." />
              <button onClick={sendMessage}><Send size={18}/></button>
            </div>
          </div>

          <div className="panel">
            <div className="card">
              <h3><Video size={18}/> Call</h3>
              <video ref={localVideo} autoPlay muted playsInline />
              <video ref={remoteVideo} autoPlay playsInline />
              <p><Mic size={14}/> {callOn ? "In call" : "Not in call"}</p>
            </div>

            <div className="card">
              <h3><Users size={18}/> Friends</h3>
              <input placeholder="Username" value={friendName} onChange={e => setFriendName(e.target.value)} />
              <button onClick={addFriend}><UserPlus size={15}/> Add Friend</button>

              <h4>Requests</h4>
              {friendRequests.map(r => <button key={r.id} onClick={() => acceptFriend(r.id)}>Accept {r.from}</button>)}

              <h4>Friends</h4>
              {friends.map(f => <p key={f.id}>@{f.username}</p>)}
            </div>

            <div className="card">
              <h3><Bot size={18}/> AI Helper</h3>
              <textarea value={aiText} onChange={e => setAiText(e.target.value)} placeholder="Ask AI..." />
              <button onClick={askAI}>Ask AI</button>
              <p>{aiReply}</p>
            </div>

            <div className="card">
              <h3>Activities</h3>
              <select value={activityType} onChange={e => setActivityType(e.target.value)}>
                <option value="youtube">YouTube</option>
                <option value="spotify">Spotify</option>
                <option value="applemusic">Apple Music</option>
                <option value="netflix">Netflix</option>
              </select>
              <input placeholder="Activity URL" value={activityUrl} onChange={e => setActivityUrl(e.target.value)} />
              <button onClick={startActivity}>Start Activity</button>

              {activity && activity.type === "youtube" && <iframe src={youtubeEmbed(activity.url)} />}
              {activity && activity.type !== "youtube" && <a target="_blank" href={activity.url}>Open {activity.type}</a>}
            </div>
          </div>
        </section>
      </main>
    </div>
  )
}
