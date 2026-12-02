const dns = require('dns');
dns.setServers(['8.8.8.8', '1.1.1.1']);
// 1. Bibliotecas
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const mongoose = require('mongoose');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const path = require('path');
require('dotenv').config();

// 2. Criação do App e Servidor HTTP + Socket.io
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

app.set('io', io);

// 3. Middlewares e arquivos estáticos
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname)));

// 4. Rotas de páginas
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/dashboard.html', (req, res) => {
    res.sendFile(path.join(__dirname, 'dashboard.html'));
});

// 5. Conexão com o Banco de Dados
if (!process.env.MONGO_URI) {
    console.error("❌ AVISO: Variável MONGO_URI não foi configurada no .env!");
} else {
    mongoose.connect(process.env.MONGO_URI)
        .then(() => console.log("🧪 Conectado ao MongoDB do Laboratório"))
        .catch(err => console.error("❌ Erro ao conectar ao banco:", err.message));
}

// Importação de Models e Controllers
const Usuario = require('./models/Usuario');
const Mensagem = require('./models/Mensagem');
const Jogador = require('./models/Jogador');
const chatController = require('./controllers/chatController');

// 6. Rota para gerar Token JWT (incluindo role do RBAC)
app.post('/api/auth/token', async (req, res) => {
    const { nickname } = req.body;
    if (!nickname) {
        return res.status(400).json({ erro: "Nickname é obrigatório para gerar credencial." });
    }

    let role = "user";
    let userId = null;

    try {
        let usuario = await Usuario.findOne({ nickname });
        if (!usuario) {
            usuario = await Usuario.create({ nickname, role: "user" });
        }
        role = usuario.role;
        userId = usuario._id;
    } catch (err) {
        console.error("Aviso ao buscar/criar Usuario:", err.message);
    }

    const secret = process.env.JWT_SECRET || "chave_secreta_padrao_laboratorio";
    const token = jwt.sign({ id: userId, nickname, role }, secret, { expiresIn: '8h' });

    return res.json({ token, nickname, role });
});

// 7. Registro das Rotas da Aplicação
const chatRoutes = require('./routes/chatRoutes');
const documentRoutes = require('./routes/documentRoutes');
const analyticsRoutes = require('./routes/analyticsRoutes');

app.use('/api/chat', chatRoutes);
app.use('/api/chat/documento', documentRoutes);
app.use('/api/analytics', analyticsRoutes);

// 8. Rota do Ranking
app.get('/api/ranking', async (req, res) => {
    try {
        const top = await Jogador.find().sort({ xp: -1 }).limit(10);
        res.json(top);
    } catch (err) {
        res.status(500).json({ erro: "Erro ao buscar ranking" });
    }
});

// 9. Rota de Saúde (Health Check)
app.get('/api/health', async (req, res) => {
    const dbStatus = mongoose.connection.readyState === 1 ? 'conectado' : 'desconectado';
    res.status(200).json({
        status: "ok",
        bancoDeDados: dbStatus,
        timestamp: new Date().toISOString(),
        servidor: "online"
    });
});

// ======================================================
// 10. WEBSOCKETS COM SEGURANÇA JWT (SPRINT 7 & 8)
// ======================================================

io.use((socket, next) => {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (!token) {
        return next(new Error("Acesso negado: Token JWT não fornecido."));
    }

    try {
        const secret = process.env.JWT_SECRET || "chave_secreta_padrao_laboratorio";
        const decodificado = jwt.verify(token, secret);
        socket.usuario = decodificado;
        next();
    } catch (err) {
        return next(new Error("Acesso negado: Token JWT inválido ou expirado."));
    }
});

io.on('connection', (socket) => {
    const nickname = socket.usuario.nickname;
    console.log(`🟢 [Socket] ${nickname} conectou (${socket.id})`);

    // Contador de usuários online
    io.emit('usuariosOnline', io.sockets.sockets.size);

    // Indicador "está digitando..."
    socket.on('digitando', () => {
        socket.broadcast.emit('usuarioDigitando', { nickname, digitando: true });
    });

    socket.on('parouDeDigitar', () => {
        socket.broadcast.emit('usuarioDigitando', { nickname, digitando: false });
    });

    // Sala Pública + Bot Moderador
    socket.on('novaMensagem', async (dados) => {
        const textoBruto = typeof dados === 'string' ? dados : (dados && (dados.texto || dados.mensagem));
        const texto = (textoBruto || '').trim();
        if (!texto) return;

        // Garante que o aviso de digitação suma assim que a mensagem for enviada
        socket.broadcast.emit('usuarioDigitando', { nickname, digitando: false });

        try {
            await Mensagem.create({
                role: 'user',
                nickname,
                conteudo: texto,
                tokensGastos: 0
            });
        } catch (err) {
            console.error("Erro ao salvar mensagem do usuário:", err.message);
        }

        // Envia para todos da sala
        io.emit('mensagemRecebida', {
            nickname,
            texto,
            isBot: false,
            timestamp: new Date()
        });

        // Gatilho do Agente IA (@gemini ou @bot)
        if (/(@gemini|@bot)/i.test(texto)) {
            io.emit('usuarioDigitando', { nickname: "🤖 Moderador Gemini", digitando: true });
            try {
                const { resposta, tokensGastos } = await chatController.gerarRespostaIA(texto, nickname);

                io.emit('mensagemRecebida', {
                    nickname: "🤖 Moderador Gemini",
                    texto: resposta,
                    isBot: true,
                    timestamp: new Date()
                });

                // Atualiza Dashboard em tempo real
                io.emit('novoGastoDeToken', {
                    tokensGastos,
                    nickname,
                    timestamp: new Date()
                });
            } catch (erro) {
                console.error("Erro no Bot Moderador:", erro);
                io.emit('mensagemRecebida', {
                    nickname: "🤖 Moderador Gemini",
                    texto: "⚠️ O reator quântico sofreu uma sobrecarga ao processar sua solicitação!",
                    isBot: true,
                    timestamp: new Date()
                });
            } finally {
                io.emit('usuarioDigitando', { nickname: "🤖 Moderador Gemini", digitando: false });
            }
        }
    });

    socket.on('disconnect', () => {
        console.log(`🔴 [Socket] ${nickname} desconectou (${socket.id})`);
        io.emit('usuariosOnline', io.sockets.sockets.size);
        socket.broadcast.emit('usuarioDigitando', { nickname, digitando: false });
    });
});

// 11. Inicialização do Servidor
const PORT = process.env.PORT || 3000;

if (!process.env.VERCEL) {
    server.listen(PORT, () => console.log(`🚀 Reator + WebSockets rodando na porta ${PORT}`));
}

module.exports = app;