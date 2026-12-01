const mongoose = require('mongoose');

const MensagemSchema = new mongoose.Schema({
    role: { type: String, required: true }, // 'user' ou 'model'
    nickname: { type: String, default: 'Anônimo' },
    conteudo: { type: String, required: true },
    tokensGastos: { type: Number, default: 0 },
    timestamp: { type: Date, default: Date.now }
});

module.exports = mongoose.model('Mensagem', MensagemSchema);