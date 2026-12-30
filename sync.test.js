import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { render, sync } from './sync.js'

const original = '\uFEFF# 测试\r\n\r\nPersona  '
const rule = 'first\nsecond'
function fixture(t) {
  const home = fs.mkdtempSync(join(tmpdir(), 'orca-test-'))
  t.after(() => fs.rmSync(home, {recursive:true,force:true}))
  const write = (name, text) => {
    const path = join(home, name)
    fs.mkdirSync(join(path, '..'), {recursive:true})
    fs.writeFileSync(path, text)
    return path
  }
  const bot = name => {
    write(`.orca/bots/${name}/bot.json`, JSON.stringify({name,id:name}))
    write(`.orca/bots/${name}/MEMORY.md`, 'memory')
    return write(`.orca/bots/${name}/SOUL.md`, original)
  }
  const config = '.config/magpie/'
  write(config+'plugins.json',JSON.stringify({plugins:[{spec:'github:tcflying/magpie-orca-rules#v0.1.0'}]}))
  write(config+'library.json',JSON.stringify({instructions:{agents:['orca-rules','pi']}}))
  write(config+'library/instructions.md','shared')
  write(config+'library/instructions/orca-rules.md',rule)
  write('.magpie-orca-rules/instructions.md',`<!-- magpie:begin test -->\nshared\n\n${rule}\n<!-- magpie:end -->`)
  return {home,bot,write,soul:bot('a'),config}
}
const text = file => fs.readFileSync(file,'utf8')

test('preserve BOM, line endings, user edits and exact rollback', () => {
  const added = render(original,rule)
  assert.equal(render(added,rule),added)
  assert.ok(added.includes('first\r\nsecond'))
  assert.equal(render(added,''),original)
  const edited = 'head'+added+'\r\ntail'
  assert.equal(render(render(edited,'new'),''),'head'+original+'\r\ntail')
  assert.equal(render('first\r\nsecond',rule),'first\r\nsecond')
  for (const bad of [added+added,added.replace('first','edited'),added.slice(0,-2)]) assert.throws(()=>render(bad,''))
})

test('only the agent extra reaches current and new bots, backup and removal', t => {
  const {home,bot,soul,write,config} = fixture(t)
  assert.equal(sync(home).changed,1)
  assert.equal(sync(home).changed,0)
  const b=bot('b')
  assert.equal(sync(home).changed,1)
  assert.equal(text(soul),text(b))
  assert.equal(text(soul).includes('shared'),false)
  const folder=join(home,'.magpie-orca-rules/backups/a')
  assert.equal(text(join(folder,fs.readdirSync(folder)[0])),original)
  write(config+'library/instructions.md',rule)
  assert.equal(sync(home).changed,2)
  write(config+'library/instructions.md','shared')
  assert.equal(sync(home).changed,2)
  write(config+'library.json','{"instructions":{"agents":[]}}')
  assert.equal(sync(home).changed,2)
  assert.equal(text(soul),original)
  assert.equal(text(join(home,'.orca/bots/a/MEMORY.md')),'memory')
})

test('reject links, concurrent edit and lock contention', t => {
  const {home,soul,write}=fixture(t)
  const link=join(home,'alias')
  fs.linkSync(soul,link)
  assert.equal(sync(home).errors.length,1)
  fs.unlinkSync(link)
  const external=join(home,'elsewhere')
  write('elsewhere/bot.json','{"id":"x","name":"x"}')
  write('elsewhere/SOUL.md','outside')
  fs.symlinkSync(external,join(home,'.orca/bots/link'),'junction')
  const save=fs.writeFileSync
  t.mock.method(fs,'writeFileSync',(path,...args)=>{
    save(path,...args)
    if(String(path).includes('backups')) save(soul,'manual')
  })
  assert.deepEqual(sync(home).errors,['concurrent edit'])
  assert.equal(text(soul),'manual')
  assert.equal(text(join(external,'SOUL.md')),'outside')
  write('.magpie-orca-rules/sync.lock','')
  assert.throws(()=>sync(home),{code:'EEXIST'})
})
