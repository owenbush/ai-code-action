import { tool } from 'ai'
import { z } from 'zod'
import type { Sandbox } from '../sandbox.js'

export function createRunCommand(sandbox: Sandbox) {
  return tool({
    description:
      'Run a bash command, such as tests or linters, in an isolated container with a copy of the repository. ' +
      'There is no network and no .git directory. File changes are visible to later commands but not to other tools, ' +
      'and are discarded at the end. Commands time out after 60 seconds.',
    inputSchema: z.object({
      command: z.string().describe('The bash command to run'),
    }),
    execute: ({ command }) => sandbox.run(command),
  })
}
