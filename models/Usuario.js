const mongoose = require('mongoose');

const UsuarioSchema = new mongoose.Schema({
    nickname: { type: String, required: true, unique: true },
    role: { type: String, default: "user" },
    criadoEm: { type: Date, default: Date.now }
});

module.exports = mongoose.model('Usuario', UsuarioSchema);