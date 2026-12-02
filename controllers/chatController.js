const { GoogleGenerativeAI } = require("@google/generative-ai");
const Jogador = require('../models/Jogador');
const Mensagem = require('../models/Mensagem');
const axios = require('axios');

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

const MODELOS_FALLBACK = [
    "gemini-3.5-flash-lite",
    "gemini-3.6-flash",
    "gemini-3.8-flash",
    "gemini-3.1-flash-lite"
];

// FERRAMENTA 1: Clima
async function buscarClimaTempoReal(cidade) {
    try {
        const url = `https://api.openweathermap.org/data/2.5/weather?q=${cidade}&units=metric&appid=${process.env.WEATHER_API_KEY}&lang=pt_br`;
        const res = await axios.get(url);
        return {
            temp: res.data.main.temp,
            condicao: res.data.weather[0].description,
            cidade: res.data.name
        };
    } catch (err) {
        return { erro: "Cidade não encontrada no mapa mundi do laboratório!" };
    }
}

// FERRAMENTA 2: Sistema de XP
async function adicionarXP(nickname, acao) {
    let pontos = acao === "acertou" ? 50 : -10;
    let jogador = await Jogador.findOne({ nickname });

    if (!jogador) {
        jogador = new Jogador({ nickname, xp: 0 });
    }

    jogador.xp += pontos;
    if (jogador.xp < 0) jogador.xp = 0;

    if (jogador.xp >= 500) jogador.nivel = "Lenda do Código 🏆";
    else if (jogador.xp >= 200) jogador.nivel = "Sênior 👨‍🔬";
    else if (jogador.xp >= 100) jogador.nivel = "Pleno 🧪";
    else jogador.nivel = "Novato 🛡️";

    await jogador.save();
    return { novoXP: jogador.xp, nivel: jogador.nivel, mensagem: `XP alterado em ${pontos}!` };
}

const tools = [{
    functionDeclarations: [
        {
            name: "buscarClimaTempoReal",
            description: "Obtém o clima de uma cidade. Use sempre que o usuário perguntar sobre tempo, temperatura ou se deve levar casaco.",
            parameters: { type: "OBJECT", properties: { cidade: { type: "STRING" } }, required: ["cidade"] }
        },
        {
            name: "adicionarXP",
            description: "Adiciona ou remove XP do jogador. 'acertou' para respostas corretas, 'errou' para respostas erradas.",
            parameters: {
                type: "OBJECT",
                properties: {
                    nickname: { type: "STRING" },
                    acao: { type: "STRING", enum: ["acertou", "errou"] }
                },
                required: ["nickname", "acao"]
            }
        }
    ]
}];

// Função reutilizável (HTTP REST + WebSocket Moderador) com Fallback automático
exports.gerarRespostaIA = async (pergunta, nickname) => {
    let textoResposta = null;
    let tokensGastos = 0;
    let ultimoErro = null;

    for (const nomeModelo of MODELOS_FALLBACK) {
        try {
            const model = genAI.getGenerativeModel({
                model: nomeModelo,
                tools: tools,
                systemInstruction: `Você é o Cientista Maluco e Moderador do Laboratório de Overflowia.
                Seu objetivo é ajudar os usuários na sala pública e ensinar programação com charadas.
                Se o usuário acertar, use adicionarXP(acao='acertou'). Se errar, use adicionarXP(acao='errou').
                O usuário que chamou você é: ${nickname}. Seja direto, ansioso, use emojis de ciência e fale sobre o reator!`
            });

            const chat = model.startChat();
            let result = await chat.sendMessage(pergunta);
            let response = result.response;
            tokensGastos = result.response.usageMetadata ? result.response.usageMetadata.totalTokenCount : 0;

            // Loop de Function Calling
            const calls = response.functionCalls();
            if (calls && calls.length > 0) {
                const responseParts = [];
                for (const call of calls) {
                    if (call.name === "buscarClimaTempoReal") {
                        const data = await buscarClimaTempoReal(call.args.cidade);
                        responseParts.push({ functionResponse: { name: call.name, response: data } });
                    }
                    if (call.name === "adicionarXP") {
                        const data = await adicionarXP(nickname, call.args.acao);
                        responseParts.push({ functionResponse: { name: call.name, response: data } });
                    }
                }
                result = await chat.sendMessage(responseParts);
                response = result.response;
                tokensGastos += result.response.usageMetadata ? result.response.usageMetadata.totalTokenCount : 0;
            }

            textoResposta = response.text();
            break; // Deu certo, sai do loop!
        } catch (err) {
            ultimoErro = err;
            console.warn(`⚠️ Modelo ${nomeModelo} falhou (${err.status || err.message}), tentando próximo...`);
        }
    }

    if (!textoResposta) {
        throw ultimoErro;
    }

    // Salva a mensagem da IA no MongoDB com a contagem de tokens
    try {
        await Mensagem.create({
            role: 'model',
            nickname: '🤖 Moderador Gemini',
            conteudo: textoResposta,
            tokensGastos: tokensGastos
        });
    } catch (dbErr) {
        console.error("Erro ao salvar mensagem da IA no MongoDB:", dbErr.message);
    }

    return { resposta: textoResposta, tokensGastos };
};

exports.enviarPergunta = async (req, res) => {
    const { pergunta, nickname } = req.body;

    try {
        await Mensagem.create({
            role: 'user',
            nickname: nickname || 'Anônimo',
            conteudo: pergunta,
            tokensGastos: 0
        });

        const { resposta, tokensGastos } = await exports.gerarRespostaIA(pergunta, nickname);

        const io = req.app.get('io');
        if (io) {
            io.emit('novoGastoDeToken', { tokensGastos, nickname, timestamp: new Date() });
        }

        res.json({ sucesso: true, resposta, tokensGastos });
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ sucesso: false, erro: "O Reator explodiu! Erro no servidor." });
    }
};

exports.limparHistorico = async (req, res) => {
    res.json({ sucesso: true });
};