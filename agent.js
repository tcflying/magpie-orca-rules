export const agent = {
  id: 'orca-rules', name: 'Orca Bot 公共指令', dir: '~/.orca/bots',
  config: '~/.magpie-orca-rules/settings.json',
  library: { instructions: '~/.magpie-orca-rules/instructions.md' },
  notice: '请在资源库的指令页编辑 Orca Bot 专属附加指令。模型由内置 Orca 管理。'
}
export function connect() { return {} }
