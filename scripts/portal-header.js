// Quita o cambia la línea inferior del header del portal (Customer Accounts).
//
// Uso:
//   npm run portal:header -- --id <configId> --hide                 quita la línea (el checkout no cambia):
//                                                                   divided=false y borde del header = color de fondo
//   npm run portal:header -- --id <configId> --show                 vuelve a mostrarla
//   npm run portal:header -- --id <configId> --color '#E5E5E5'      cambia su color (solo portal)
//   npm run portal:header -- --id <configId> --hide --include-checkout   quita la línea también en el checkout
//   npm run portal:header -- --id <configId> --revert config/backups/<archivo>.json
// Opciones comunes: --dry-run, --allow-published
// Para ver los ids: npm run configs
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getPortalHeader,
  portalHeaderValues,
  portalHeaderInput,
  portalHeaderBackground,
  updatePortalBranding,
  toConfigGid,
} from '../src/lib/checkout-config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const DRY_RUN = flag('--dry-run');
const ALLOW_PUBLISHED = flag('--allow-published');
const INCLUDE_CHECKOUT = flag('--include-checkout');
const id = opt('--id');
const color = opt('--color');
const revertPath = opt('--revert');
const hide = flag('--hide');
const show = flag('--show');

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

if (!id || id.startsWith('--')) fail('Falta --id <configId>. Ejecuta "npm run configs" para ver los IDs disponibles.');
if (hide && show) fail('Usa --hide o --show, no los dos.');
if (color !== undefined && !/^#[0-9a-fA-F]{6}$/.test(color)) fail(`--color debe ser un hex de 6 dígitos, p. ej. '#E5E5E5' (recibido: ${color}).`);
if (!hide && !show && color === undefined && !revertPath) fail('Indica qué hacer: --hide, --show, --color <hex> o --revert <backup>.');

// 1. Estado actual
const current = await getPortalHeader(id);
const before = portalHeaderValues(current);
console.log(`Configuración: ${current.name}  (${current.id})${current.isPublished ? '  [PUBLICADA]' : ''}`);
console.log('Valores actuales:');
console.log(JSON.stringify(before, null, 2));

// 2. Qué enviar
let values = {};
if (revertPath) {
  const backup = JSON.parse(await readFile(path.resolve(ROOT, revertPath), 'utf8'));
  if (backup.id !== toConfigGid(id)) fail(`El backup es de ${backup.id}, no de ${toConfigGid(id)}.`);
  values = portalHeaderValues(backup);
  console.log(`\nRevirtiendo a los valores de ${revertPath}.`);
} else {
  if (hide || show) {
    values.globalDivided = show;
    if (!INCLUDE_CHECKOUT) {
      // El global también afecta al checkout: se fija ahí el valor que tenía.
      // Si nunca se definió, se asume true (línea visible, valor por defecto de Shopify).
      values.checkoutDivided = before.checkoutDivided ?? before.globalDivided ?? true;
    }
  }
  if (hide && color === undefined) {
    // El header de Customer Accounts no tiene `divided` propio y puede ignorar el global:
    // la línea usa el color de borde del header, así que se iguala al fondo.
    const bg = portalHeaderBackground(current) ?? '#FFFFFF';
    values.portalBorder = bg.toUpperCase();
    console.log(`\nEl borde del header del portal se iguala al fondo (${values.portalBorder}).`);
  }
  if (color !== undefined) values.portalBorder = color.toUpperCase();
}
const input = portalHeaderInput(values);

if (current.isPublished && !ALLOW_PUBLISHED && !DRY_RUN) {
  fail(
    '\nLa configuración está PUBLICADA: los cambios se verán en vivo.\n' +
      'Usa una copia sin publicar, o vuelve a ejecutar con --allow-published.',
  );
}

if (DRY_RUN) {
  console.log('\nInput que se enviaría a checkoutAndAccountsConfigurationUpdate:');
  console.log(JSON.stringify({ id: current.id, configuration: input }, null, 2));
  process.exit(0);
}

// 3. Backup (sirve para --revert)
const backupDir = path.join(ROOT, 'config', 'backups');
await mkdir(backupDir, { recursive: true });
const backupFile = path.join(
  backupDir,
  `${current.id.split('/').pop()}-portal-header-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
);
await writeFile(backupFile, JSON.stringify(current, null, 2));
console.log(`\nBackup del estado anterior: ${path.relative(ROOT, backupFile)}`);

// 4. Aplicar
const payload = await updatePortalBranding(current.id, input);
const userErrors = payload?.userErrors ?? [];
if (userErrors.length) {
  console.error('\nuserErrors:');
  for (const e of userErrors) {
    console.error(`  - [${(e.field ?? []).join('.')}] ${e.message}${e.code ? ` (${e.code})` : ''}`);
  }
  process.exit(1);
}

const after = portalHeaderValues(await getPortalHeader(current.id));
console.log(`\nConfiguración actualizada: ${payload.configuration.name} (${payload.configuration.id})`);
console.log(JSON.stringify(after, null, 2));
console.log(`\nPara revertir: npm run portal:header -- --id ${current.id} --revert ${path.relative(ROOT, backupFile)}`);
console.log('Revisa el resultado en Admin > Configuración > Checkout > Personalizar (vista previa de Customer Accounts).');
