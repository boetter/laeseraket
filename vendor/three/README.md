# three.js (selvhostet)

`three.module.min.js` er three.js **r187** (MIT, se `LICENSE`) samlet til én ES-modulfil.
CSP'en tillader kun `script-src 'self'`, så biblioteket kan ikke hentes fra et CDN.

Filen er dannet sådan (three udgiver ikke længere selv en minificeret udgave):

```bash
npm pack three@0.187.0 && tar -xzf three-0.187.0.tgz
npx esbuild@0.25 package/build/three.module.js --bundle --minify --format=esm --target=es2020 --legal-comments=inline --outfile=three.module.min.js
```
