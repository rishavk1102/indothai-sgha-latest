const { Server } = require("socket.io");
const fs = require("fs");
const path = require("path");
const cookie = require("cookie");
const jwt = require("jsonwebtoken");
require('dotenv').config();


let io;

function initializeSocket(server) {
    io = new Server(server, {
        cors: {
            origin: "*",
            credentials: true,
            methods: ["GET", "POST"],
        },
        maxHttpBufferSize: 15 * 1024 * 1024,
    });

    // Identify the signed-in user when a token is present. Airport scope uses socket.user.
    io.use((socket, next) => {
        try {
            const header = socket.handshake.headers?.cookie || "";
            const cookies = cookie.parse(header);
            const authToken = socket.handshake.auth?.token;
            const bearer = String(socket.handshake.headers?.authorization || "").replace(/^Bearer\s+/i, "").trim();
            const token = authToken || cookies.accessToken || bearer;
            if (token) socket.user = jwt.verify(token, process.env.JWT_SECRET);
        } catch (err) {
            socket.user = null;
        }
        return next();
    });


    io.on("connection", (socket) => {
        console.log(`✅ User connected: ${socket.id} (User ID: ${socket.user?.id})`);

        const eventsDir = path.join(__dirname, "events");
        if (fs.existsSync(eventsDir)) {
            fs.readdirSync(eventsDir).forEach((file) => {
                if (file.endsWith(".js")) {
                    const eventHandler = require(path.join(eventsDir, file));
                    eventHandler(io, socket); // Each handler can access socket.user
                }
            });
        }

        socket.on("disconnect", () => {
            console.log(`👋 User disconnected`);
        });
    });
}

function getIO() {
    if (!io) {
        console.warn("❌ Socket.io not initialized. Skipping emit.");
    }
    return io;
}

module.exports = initializeSocket;
module.exports.getIO = getIO;
