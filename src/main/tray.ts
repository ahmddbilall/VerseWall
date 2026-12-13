import { Menu, nativeImage, Tray } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export interface TrayControllerOptions {
  iconPaths: string[];
  isPaused: () => boolean;
  onNextNow: () => void;
  onTogglePause: () => void;
  onOpenSettings: () => void;
  onRestoreOriginal: () => void;
  onQuit: () => void;
}

export class TrayController {
  private tray: Tray | null = null;

  constructor(private readonly options: TrayControllerOptions) {}

  create(): void {
    if (this.tray) return;

    let icon = nativeImage.createEmpty();
    for (const p of this.options.iconPaths) {
      if (existsSync(p)) {
        const loaded = nativeImage.createFromPath(p);
        if (!loaded.isEmpty()) {
          icon = loaded.resize({ width: 16, height: 16 });
          break;
        }
      }
    }

    this.tray = new Tray(icon);
    this.tray.setToolTip('VerseWall');
    this.tray.on('double-click', () => {
      this.options.onOpenSettings();
    });
    this.refreshMenu();
  }

  refreshMenu(): void {
    if (!this.tray) return;
    const paused = this.options.isPaused();
    const menu = Menu.buildFromTemplate([
      {
        label: 'Next now',
        click: () => this.options.onNextNow(),
      },
      {
        label: paused ? 'Resume' : 'Pause',
        click: () => this.options.onTogglePause(),
      },
      { type: 'separator' },
      {
        label: 'Open settings',
        click: () => this.options.onOpenSettings(),
      },
      {
        label: 'Restore original wallpaper',
        click: () => this.options.onRestoreOriginal(),
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => this.options.onQuit(),
      },
    ]);
    this.tray.setContextMenu(menu);
  }

  destroy(): void {
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
  }
}

export function resolveTrayIconCandidates(options: {
  isPackaged: boolean;
  appPath: string;
  resourcesPath: string;
}): string[] {
  return [
    join(options.appPath, 'packaging', 'icon.ico'),
    join(options.appPath, 'packaging', 'icon.png'),
    join(options.resourcesPath, 'icon.ico'),
    join(options.resourcesPath, 'icon.png'),
  ];
}
