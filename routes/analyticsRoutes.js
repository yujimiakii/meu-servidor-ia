const express = require('express');
const router = express.Router();
const Mensagem = require('../models/Mensagem');
const Usuario = require('../models/Usuario');
const autenticarToken = require('../middlewares/authMiddleware');
const apenasAdmin = require('../middlewares/apenasAdmin');

// Rota protegida em camada dupla: JWT válido + Role Admin
router.get("/tokens", autenticarToken, apenasAdmin, async (req, res) => {
    try {
        // Soma feita diretamente no MongoDB com Aggregation Pipeline ($group e $sum)
        const resumo = await Mensagem.aggregate([
            {
                $group: {
                    _id: null,
                    totalTokens: { $sum: "$tokensGastos" },
                    totalMensagens: { $sum: 1 }
                }
            }
        ]);

        const porDia = await Mensagem.aggregate([
            {
                $group: {
                    _id: { $dateToString: { format: "%Y-%m-%d", date: "$timestamp" } },
                    tokens: { $sum: "$tokensGastos" },
                    mensagens: { $sum: 1 }
                }
            },
            { $sort: { _id: 1 } }
        ]);

        const totalUsuarios = await Usuario.countDocuments();
        const dadosResumo = resumo[0] || { totalTokens: 0, totalMensagens: 0 };

        return res.json({
            totalTokens: dadosResumo.totalTokens,
            totalMensagens: dadosResumo.totalMensagens,
            totalUsuarios,
            porDia
        });
    } catch (erro) {
        console.error("Erro no Analytics:", erro);
        return res.status(500).json({ erro: "Erro ao calcular métricas de analytics." });
    }
});

module.exports = router;