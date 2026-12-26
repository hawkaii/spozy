/** Copy text: the desktop's own tool first, else ask the terminal (OSC 52). */

const tools = (env: NodeJS.ProcessEnv): string[][] => [
  ...(env.WAYLAND_DISPLAY ? [["wl-copy"]] : []),
  ...(env.DISPLAY ? [["xclip", "-selection", "clipboard"], ["xsel", "-ib"]] : []),
  ...(process.platform === "darwin" ? [["pbcopy"]] : []),
]

export async function copyText(text: string, terminal: { write(data: string): void }, env = process.env): Promise<void> {
  // Over ssh the desktop's clipboard is on the wrong computer.
  for (const command of env.SSH_CONNECTION ? [] : tools(env)) {
    if (!Bun.which(command[0]!)) continue
    try {
      const proc = Bun.spawn(command, { stdin: new Blob([text]), stdout: "ignore", stderr: "ignore" })
      if ((await proc.exited) === 0) return
    } catch {}
  }
  terminal.write(`\x1b]52;c;${Buffer.from(text).toString("base64")}\x07`)
}
