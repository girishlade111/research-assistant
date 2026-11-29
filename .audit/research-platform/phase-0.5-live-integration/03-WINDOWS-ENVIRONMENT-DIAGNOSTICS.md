# 03. Windows Development Environment Diagnostics

Read-only inspection of the Windows host returned:
- **OS**: `Microsoft Windows 11 Home Insider Preview Single Language`, Version `10.0.26340` (`Build 26340`, `64-bit`)
- **CPU**: `Intel(R) Core(TM) i5-10200H CPU @ 2.40GHz` (`4` cores, `8` logical processors)
- **Memory**: `8,221,704 KB` (~7.84 GB total), `416,660 KB` (~407 MB free at baseline)
- **Disk (`C:`)**: `108,382,576,640` bytes (~100.9 GB free)
- **Hypervisor / WSL**: `Hyper-V Requirements: A hypervisor has been detected.` `wsl.exe` present with `Default Version: 2` and **0 installed distributions** (`Windows Subsystem for Linux has no installed distributions`).
- **Container Runtimes**: `docker => NOT_FOUND`, `podman => NOT_FOUND`; `C:\Program Files\Docker\Docker\Docker Desktop.exe` and `%LOCALAPPDATA%\Programs\Docker\Docker Desktop.exe` do not exist.
- **Package Manager**: `winget` available (`C:\Users\Girish Lade\AppData\Local\Microsoft\WindowsApps\winget.exe`).
- **Node / Python / Browsers**: `Node v26.4.0`, `npm 11.17.0`, `Python 3.14.6`, Chrome (`chrome.exe`) + Edge installed.
- **Port Check (`3000`, `8080`, `11235`, `3128`)**: All free, zero conflicts.

## Exact Docker Unavailability Cause
Docker Desktop is **not installed** on the machine, and WSL 2 currently has **no Linux distribution** installed. Installing Docker Desktop (or WSL Ubuntu + Docker Engine inside WSL) requires administrator elevation and potentially a Windows restart.
