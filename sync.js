import fs from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { createHash, randomUUID } from 'node:crypto'

const begin = '<!-- magpie-orca-rules:begin '
const end = '<!-- magpie-orca-rules:end -->'
const hash = value => createHash('sha256').update(value).digest('hex')
const normal = s => s.replace(/\r\n/g, '\n').trim()
const fail = reason => { throw Error(reason) }

// Only direct descendants of a real directory are eligible. Never create bot files.
function check(path, directory = false) {
  const st = fs.lstatSync(path)
  if (st.isSymbolicLink() || !(directory ? st.isDirectory() : st.isFile() && st.nlink === 1)) fail('unsafe path')
  return st
}
function read(path) {
  if (check(path).size > 2 ** 20) fail('file too large')
  const data = fs.readFileSync(path)
  const text = data.toString('utf8')
  if (!Buffer.from(text).equals(data) || text.includes('\0')) fail('unsupported encoding')
  return text
}
function optional(path) {
  try { return read(path) } catch (e) { if (e.code === 'ENOENT') return ''; throw e }
}
function directory(path) {
  try { fs.mkdirSync(path, { mode: 0o700 }) } catch (e) { if (e.code !== 'EEXIST') throw e }
  check(path, true)
  return path
}
function desired(home, state) {
  const config = join(home, '.config'), base = join(config, 'magpie')
  check(config, true); check(base, true)
  const plugins = JSON.parse(optional(join(base, 'plugins.json')) || '{"plugins":[]}').plugins
  if (!plugins.some(p => !p.off && /(?:^|[\\/:])magpie-orca-rules(?:\.git)?(?:[#@][^\\/]*)?[\\/]?$/i.test(p.spec))) return ''
  const { instructions } = JSON.parse(optional(join(base, 'library.json')) || '{}')
  if (!instructions?.agents?.includes('orca-rules')) return ''
  const target = normal(optional(join(state, 'instructions.md')))
  if (!target) return ''
  const lib = join(base, 'library'), extra = join(lib, 'instructions')
  check(lib, true)
  if (!fs.existsSync(extra)) return ''
  check(extra, true)
  const rule = normal(optional(join(extra, 'orca-rules.md')))
  if (!rule) return ''
  const lines = target.split('\n')
  if (!lines.shift().startsWith('<!-- magpie:begin ') || lines.pop() !== '<!-- magpie:end -->') fail('invalid library file')
  if (!('\n' + lines.join('\n') + '\n').includes('\n' + rule + '\n')) fail('save pending')
  // Never distribute the combined Library file. The underlying agent can already receive it.
  for (const {id} of instructions.sets?.length ? instructions.sets : [{id:'default'}]) {
    if (!/^[\w-]+$/.test(id)) fail('invalid set')
    const sets = join(lib, 'instruction-sets')
    if (id !== 'default') check(sets, true)
    const shared = normal(optional(id === 'default' ? join(lib, 'instructions.md') : join(sets, id + '.md')))
    if (shared && (shared.includes(rule) || rule.includes(shared))) return ''
  }
  return rule
}

export function render(old, rule) {
  if (rule.includes('magpie-orca-rules:')) fail('reserved marker')
  if (!rule && !old.includes('magpie-orca-rules:')) return old
  const count = old.split('magpie-orca-rules:').length - 1
  let prefix = old, tail = ''
  if (count) {
    const match = /(\r?\n\r?\n)<!-- magpie-orca-rules:begin ([a-f0-9]{64}) -->\r?\n([\s\S]*?)\r?\n<!-- magpie-orca-rules:end -->/.exec(old)
    if (count !== 2 || !match || hash(match[3].replace(/\r\n/g, '\n')) !== match[2]) fail('edited block')
    prefix = old.slice(0, match.index); tail = old.slice(match.index + match[0].length)
  }
  if (!rule || normal(prefix + tail).includes(rule)) return prefix + tail
  const nl = old.includes('\r\n') ? '\r\n' : '\n'
  return prefix + nl + nl + begin + hash(rule) + ' -->' + nl + rule.replaceAll('\n', nl) + nl + end + tail
}

function update(root, folder, state, rule) {
  const dir = join(root, folder), file = join(dir, 'SOUL.md')
  check(dir, true)
  if (!fs.existsSync(join(dir, 'bot.json')) || !fs.existsSync(file)) return false
  const bot = JSON.parse(read(join(dir, 'bot.json')))
  if (!bot.id || !bot.name) fail('invalid bot')
  const st = check(file), old = read(file), next = render(old, rule)
  if (next === old) return false
  const backups = directory(join(state, 'backups'))
  const backup = join(directory(join(backups, folder)), hash(old) + '.md')
  if (!fs.existsSync(backup)) fs.writeFileSync(backup, old, {flag:'wx', mode:0o600})
  if (read(backup) !== old) fail('invalid backup')
  const tmp = join(dir, '.orca-rules-' + randomUUID())
  fs.writeFileSync(tmp, next, {flag:'wx', mode:st.mode & 0o777})
  try {
    check(dirname(root), true); check(root, true); check(dir, true)
    if (check(file).ino !== st.ino || read(file) !== old || check(file).mtimeMs !== st.mtimeMs) fail('concurrent edit')
    fs.renameSync(tmp, file)
  } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp) }
  return true
}

export function sync(home = homedir(), remove = false) {
  const orca = join(home, '.orca'), root = join(orca, 'bots')
  const result = { changed: 0, errors: [] }
  if (!fs.existsSync(root)) return result
  check(orca, true); check(root, true)
  const state = directory(join(home, '.magpie-orca-rules')), lock = join(state, 'sync.lock')
  const fd = fs.openSync(lock, 'wx', 0o600)
  try {
    const rule = remove ? '' : desired(home, state)
    for (const item of fs.readdirSync(root, {withFileTypes:true})) {
      if (!item.isDirectory() || item.isSymbolicLink()) continue
      try { if (update(root, item.name, state, rule)) result.changed++ }
      catch (e) { result.errors.push(e.code || (e instanceof SyntaxError ? 'invalid metadata' : e.message)) }
    }
  } finally { fs.closeSync(fd); fs.unlinkSync(lock) }
  return result
}
