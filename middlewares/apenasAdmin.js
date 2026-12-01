module.exports = (req, res, next) => {
    if (req.usuario && req.usuario.role === "admin") {
        next();
    } else {
        return res.status(403).json({ erro: "Acesso negado. Área restrita a administradores." });
    }
};