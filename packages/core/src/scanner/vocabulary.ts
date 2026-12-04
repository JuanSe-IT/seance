/**
 * Word lists used by the deterministic naming and safety rules. Words are
 * compared after `words()` normalization (lower case, ASCII, no diacritics).
 * Spanish entries are included because many legacy systems in the target
 * market are in Spanish.
 */

/** Verbs that can start a tool name. */
export const VERBS: ReadonlySet<string> = new Set([
  'add', 'apply', 'approve', 'archive', 'assign', 'book', 'cancel', 'change', 'check', 'close', 'confirm',
  'create', 'edit', 'enroll', 'file', 'find', 'get', 'issue', 'list', 'lookup', 'modify', 'open', 'pay',
  'query', 'record', 'register', 'reject', 'renew', 'request', 'reserve', 'save', 'search', 'send', 'set',
  'submit', 'transfer', 'update', 'upload', 'verify', 'view',
  'actualizar', 'agregar', 'anadir', 'aprobar', 'buscar', 'cambiar', 'consultar', 'crear', 'editar',
  'enviar', 'guardar', 'inscribir', 'listar', 'modificar', 'pagar', 'registrar', 'solicitar', 'ver'
]);

/** Verbs that only read data. A tool whose name starts with one is not mutating. */
export const READ_VERBS: ReadonlySet<string> = new Set([
  'check', 'find', 'get', 'list', 'lookup', 'query', 'search', 'verify', 'view',
  'buscar', 'consultar', 'listar', 'ver'
]);

/** Words removed from tool names. */
export const STOP_WORDS: ReadonlySet<string> = new Set([
  'a', 'an', 'the', 'new', 'of', 'for', 'to', 'and', 'or', 'your', 'my', 'please', 'here', 'now',
  'el', 'la', 'los', 'las', 'un', 'una', 'de', 'del', 'para', 'y', 'o', 'nuevo', 'nueva'
]);

/**
 * Words that make a link or a form too risky to follow or submit: they may
 * delete data or end a session.
 */
export const DESTRUCTIVE_WORDS: ReadonlySet<string> = new Set([
  'delete', 'remove', 'destroy', 'erase', 'purge', 'drop', 'wipe', 'truncate', 'reset', 'logout',
  'logoff', 'signout', 'unsubscribe', 'deactivate', 'terminate',
  // Noun forms, as on confirmation pages ("Confirm deletion").
  'deletion', 'removal', 'erasure', 'termination', 'deactivation',
  'eliminar', 'borrar', 'suprimir', 'salir', 'desactivar',
  'eliminacion', 'borrado', 'supresion', 'desactivacion'
]);

/** Pairs of words that are destructive together ("sign out", "log out"). */
export const DESTRUCTIVE_PHRASES: readonly (readonly [string, string])[] = [
  ['sign', 'out'],
  ['log', 'out'],
  ['log', 'off'],
  ['cerrar', 'sesion']
];

export function containsDestructive(wordList: readonly string[]): boolean {
  if (wordList.some((word) => DESTRUCTIVE_WORDS.has(word))) return true;
  return DESTRUCTIVE_PHRASES.some(([first, second]) =>
    wordList.some((word, index) => word === first && wordList[index + 1] === second)
  );
}

/** File extensions that are not web pages; links to them are not followed. */
export const NON_PAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  'pdf', 'zip', 'gz', 'tar', 'rar', '7z', 'exe', 'msi', 'dmg', 'iso', 'csv', 'xls', 'xlsx', 'doc', 'docx',
  'ppt', 'pptx', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico', 'mp3', 'mp4', 'avi', 'mov', 'wav',
  'css', 'js', 'json', 'xml', 'txt', 'woff', 'woff2', 'ttf'
]);
