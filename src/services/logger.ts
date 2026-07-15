import fs from 'fs/promises';
import path from 'path';

const LOG_DIR = process.env.PIPELINE_LOG_DIR || path.join(process.cwd(), 'logs');

const ensureLogDir = async () => {
  try {
    await fs.mkdir(LOG_DIR, { recursive: true });
  } catch (err) {
    console.error(`Failed to create log directory ${LOG_DIR}:`, err);
  }
};

const formatLogEntry = (level: 'info' | 'warn' | 'error', message: string, meta?: any) => {
  const timestamp = new Date().toISOString();
  const base = `[${timestamp}] [${level.toUpperCase()}] ${message}`;
  if (meta === undefined || meta === null) {
    return `${base}\n`;
  }
  try {
    return `${base} ${typeof meta === 'string' ? meta : JSON.stringify(meta)}\n`;
  } catch {
    return `${base} ${String(meta)}\n`;
  }
};

export const createPipelineLogger = async (runId: string) => {
  await ensureLogDir();

  const filename = `${runId}.log`;
  const filePath = path.join(LOG_DIR, filename);
  await fs.writeFile(filePath, `=== Pipeline log ${runId} started at ${new Date().toISOString()} ===\n`, 'utf8');

  return {
    filePath,
    async append(level: 'info' | 'warn' | 'error', message: string, meta?: any) {
      try {
        const entry = formatLogEntry(level, message, meta);
        await fs.appendFile(filePath, entry, 'utf8');
      } catch (err) {
        console.error(`Failed to append pipeline log to ${filePath}:`, err);
      }
    }
  };
};
