import { sync } from './sync.js'
import { pathToFileURL } from 'node:url'

function run(remove = false) {
  try {
    const {changed, errors} = sync(undefined, remove)
    if (changed || errors.length) console.log(`Orca rules: ${changed} updated, ${errors.length} skipped due to errors`, [...new Set(errors)])
    return !errors.length
  } catch (e) {
    console.warn('Orca rules: sync paused', e.code || 'check local configuration')
    return false
  }
}

function watch() {
  run()
  return setInterval(run, 5000)
}

export const OrcaRules = async () => {
  // On a normal host shutdown Magpie may already have disabled or removed us.
  process.once('exit', () => run())
  watch().unref()
  return {}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = process.argv[2]
  if (arg === '--watch') watch()
  else if (arg === '--remove' || arg === '--sync') process.exitCode = run(arg === '--remove') ? 0 : 1
  else throw Error('Expected --watch, --sync or --remove')
}
