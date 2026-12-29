// Elige una carpeta en este equipo y comprueba que se puede usar.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { Aviso } from '../shared/flujo.ts'

const absoluta = (t: string) => path.isAbsolute(t) && !t.includes('\0') && !t.split(/[\\/]/).includes('..')

export async function carpetaUsable(ruta: unknown, { crear = false } = {}): Promise<string> {
  if (typeof ruta !== 'string' || !absoluta(ruta.trim())) throw new Aviso('Elige una carpeta de este equipo.')
  const pedida = path.resolve(ruta.trim())
  if (crear) await mkdir(pedida, { recursive: true })
  const real = await realpath(pedida).catch(() => '')
  if (!real || !(await stat(real)).isDirectory()) throw new Aviso('Esa carpeta no existe.')
  return real
}

/** Abre el selector de carpetas del sistema. Si se cancela, no devuelve nada. */
export function elegirCarpeta(titulo: string): Promise<string | null> {
  if (process.platform !== 'win32') return Promise.reject(new Aviso('En este equipo escribe la ruta de la carpeta.'))
  const script = [
    'Add-Type -AssemblyName System.Windows.Forms',
    '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
    `$d.Description = ${JSON.stringify(titulo)}`,
    '$d.ShowNewFolderButton = $true',
    'if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.SelectedPath) }',
  ].join('; ')
  return new Promise((listo, fallar) => {
    execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', script], { windowsHide: false, timeout: 300_000 }, (error, salida) => {
      if (error && !salida) return fallar(new Aviso('No se pudo abrir el selector de carpetas.'))
      const ruta = salida.trim()
      listo(ruta && existsSync(ruta) ? ruta : null)
    })
  })
}
