# Fixtures

- `family.js` — realistisk stand-in for familiens data pr. 9. december 2026: samme antal bøger og sidetal pr. læser som i produktion (9.673 sider), inkl. en rettelse og en slettet bog.
- `v2-app/` og `v2-server/` — **frosne, ordrette kopier** af klient og server, som de så ud før boghylden kom til (commit `19a4d00`). De bruges kun af kompatibilitetstests: nye servere skal kunne tale med gamle klienter, og ny kode skal regne præcis det samme ud af gamle data. Ret aldrig i dem.
