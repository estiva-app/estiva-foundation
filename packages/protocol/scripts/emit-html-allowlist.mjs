// Prints estiva-html-1's allowlist as estiva-docs publishes it (protocol/estiva-html-1.json). Run after `npm run build`:
// node scripts/emit-html-allowlist.mjs > ../../../estiva-docs/protocol/estiva-html-1.json
import { HTML_ALLOWLIST } from '../dist/index.js'

process.stdout.write(JSON.stringify(HTML_ALLOWLIST, null, 2) + '\n')
