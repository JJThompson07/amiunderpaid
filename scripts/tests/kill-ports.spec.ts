import { beforeEach, describe, expect, it } from 'vitest';
import {
  EMULATOR_HUB_PORT,
  EMULATOR_PORTS,
  type KillPortsDeps,
  lsofPids,
  parsePids,
  SERVER_PORTS,
  stopEmulators,
  stopServers
} from '../kill-ports';

// ---------- a fake process table: port → pids, with what each signal does ----------
let listening: Map<number, number[]>;
let sent: { pid: number; signal: NodeJS.Signals }[];
let logs: string[];
let onSignal: (pid: number, signal: NodeJS.Signals) => void;

const release = (pid: number): void => {
  for (const [port, pids] of listening) {
    listening.set(
      port,
      pids.filter((p) => p !== pid)
    );
  }
};

const deps: KillPortsDeps = {
  pidsOn: (port) => listening.get(port) ?? [],
  signal: (pid, signal) => {
    sent.push({ pid, signal });
    onSignal(pid, signal);
  },
  sleep: async () => undefined,
  log: (message) => {
    logs.push(message);
  }
};

const CLI = 100; // the Firebase CLI: hub, UI, logging, Auth
const JAVA = 200; // the Firestore emulator

const emulatorsUp = (): void => {
  listening.set(EMULATOR_HUB_PORT, [CLI]);
  listening.set(4000, [CLI]);
  listening.set(9099, [CLI]);
  listening.set(8080, [JAVA]);
  listening.set(9150, [JAVA]);
};

beforeEach(() => {
  listening = new Map();
  sent = [];
  logs = [];
  // a SIGINT to the CLI stops it and its Firestore child; SIGKILL/SIGTERM stop just that pid
  onSignal = (pid, signal): void => {
    release(pid);
    if (pid === CLI && signal === 'SIGINT') {
      release(JAVA);
    }
  };
});

describe('parsePids', () => {
  it('reads one pid per line, deduplicated, ignoring blanks and junk', () => {
    expect(parsePids('123\n456\n123\n\nabc\n')).toEqual([123, 456]);
    expect(parsePids('')).toEqual([]);
  });
});

describe('lsofPids', () => {
  it('parses the pids lsof prints', () => {
    expect(lsofPids(3000, () => '300\n301\n')).toEqual([300, 301]);
  });

  it('treats exit status 1 as nothing listening', () => {
    const exec = (): string => {
      throw Object.assign(new Error('Command failed'), { status: 1 });
    };
    expect(lsofPids(3000, exec)).toEqual([]);
  });

  it('throws any other failure, e.g. no lsof binary', () => {
    const exec = (): string => {
      throw Object.assign(new Error('spawnSync lsof ENOENT'), { code: 'ENOENT', status: null });
    };
    expect(() => lsofPids(3000, exec)).toThrow('ENOENT');
  });
});

describe('ports', () => {
  it('covers the emulator ports in firebase.json and the Nuxt port', () => {
    const ports = EMULATOR_PORTS.map(({ port }) => port);
    expect(ports).toEqual(expect.arrayContaining([4400, 8080, 9099]));
    expect(SERVER_PORTS.map(({ port }) => port)).toEqual([3000]);
  });
});

describe('stopEmulators', () => {
  it('does nothing when no emulator port is held', async () => {
    expect(await stopEmulators(deps)).toBe('free');
    expect(sent).toEqual([]);
  });

  it('sends SIGINT to the hub process only, so the emulators export', async () => {
    emulatorsUp();
    expect(await stopEmulators(deps)).toBe('stopped');
    expect(sent).toEqual([{ pid: CLI, signal: 'SIGINT' }]);
  });

  it('force-kills what is left when the emulators do not stop in time', async () => {
    emulatorsUp();
    onSignal = (pid, signal): void => {
      if (signal === 'SIGKILL') {
        release(pid);
      }
    };
    expect(await stopEmulators(deps, 1000)).toBe('forced');
    expect(sent).toEqual([
      { pid: CLI, signal: 'SIGINT' },
      { pid: CLI, signal: 'SIGKILL' },
      { pid: JAVA, signal: 'SIGKILL' }
    ]);
  });

  it('force-kills an orphaned emulator that has no hub to stop it cleanly', async () => {
    listening.set(8080, [JAVA]);
    expect(await stopEmulators(deps)).toBe('forced');
    expect(sent).toEqual([{ pid: JAVA, signal: 'SIGKILL' }]);
    expect(logs.join('\n')).toContain('cannot be saved');
  });

  it('keeps going when a process cannot be signalled', async () => {
    emulatorsUp();
    onSignal = (pid, signal): void => {
      if (signal === 'SIGINT') {
        throw new Error('EPERM');
      }
      release(pid);
    };
    expect(await stopEmulators(deps, 1000)).toBe('forced');
    expect(logs.join('\n')).toContain('Could not send SIGINT to process 100: EPERM');
    expect(sent.filter(({ signal }) => signal === 'SIGKILL')).toHaveLength(2);
  });

  it('fails when a port is still held after SIGKILL', async () => {
    listening.set(8080, [JAVA]);
    onSignal = (): void => {
      throw new Error('EPERM');
    };
    await expect(stopEmulators(deps)).rejects.toThrow(
      'Emulators: port 8080 still in use after SIGKILL.'
    );
  });
});

describe('stopServers', () => {
  it('does nothing when port 3000 is free', async () => {
    expect(await stopServers(deps)).toBe('free');
    expect(sent).toEqual([]);
  });

  it('sends SIGTERM to whatever holds port 3000', async () => {
    listening.set(3000, [300]);
    expect(await stopServers(deps)).toBe('stopped');
    expect(sent).toEqual([{ pid: 300, signal: 'SIGTERM' }]);
  });

  it('force-kills a server that ignores SIGTERM', async () => {
    listening.set(3000, [300]);
    onSignal = (pid, signal): void => {
      if (signal === 'SIGKILL') {
        release(pid);
      }
    };
    expect(await stopServers(deps, 1000)).toBe('forced');
    expect(sent).toEqual([
      { pid: 300, signal: 'SIGTERM' },
      { pid: 300, signal: 'SIGKILL' }
    ]);
  });

  it('fails when port 3000 is still held after SIGKILL', async () => {
    listening.set(3000, [300]);
    onSignal = (): void => {
      throw new Error('EPERM');
    };
    await expect(stopServers(deps, 1000)).rejects.toThrow(
      'Nuxt: port 3000 still in use after SIGKILL.'
    );
  });
});
