<!-- agentoscope-pr-build -->
## 빌드 결과물

커밋 `${SHORT_SHA}`을 빌드했습니다([실행 기록](${RUN_URL})). 내려받으려면 GitHub에 로그인해야 합니다. 각 묶음에는 실행 파일(`agentoscope`, Windows는 `agentoscope.exe`), `config.toml`, `plugins/opencode.js`가 들어 있습니다.

| 플랫폼 | 다운로드 |
|---|---|
| Linux x64 | [agentoscope-linux-x64](${URL_LINUX_X64}) |
| Linux arm64 | [agentoscope-linux-arm64](${URL_LINUX_ARM64}) |
| macOS arm64 | [agentoscope-darwin-arm64](${URL_DARWIN_ARM64}) |
| Windows x64 (확인용) | [agentoscope-windows-x64](${URL_WINDOWS_X64}) |

### 실행 방법

**Linux**

```sh
ARCH=x64   # arm64 기기는 ARCH=arm64
gh run download ${RUN_ID} -R ${REPO} -n agentoscope-linux-$ARCH -D agentoscope-pr
cd agentoscope-pr && chmod +x agentoscope
./agentoscope run --config config.toml
```

**macOS (Apple Silicon)**

```sh
gh run download ${RUN_ID} -R ${REPO} -n agentoscope-darwin-arm64 -D agentoscope-pr
cd agentoscope-pr && chmod +x agentoscope
./agentoscope run --config config.toml
```

브라우저로 받았다면 압축을 푼 폴더에서 먼저 `xattr -d com.apple.quarantine agentoscope`로 격리 표시를 지우세요.

**Windows (PowerShell)**

```powershell
cd $HOME
gh run download ${RUN_ID} -R ${REPO} -n agentoscope-windows-x64 -D agentoscope-pr
cd agentoscope-pr
.\agentoscope.exe run --config config.toml
```

Windows는 아직 공식 지원 플랫폼이 아니며, PR을 확인하는 용도로만 빌드합니다.

- 새 기록이 화면에 나타나기까지 최대 30초쯤 걸립니다. 파일 변경 알림이 오지 않아 30초마다 확인합니다.
- 수집한 내용을 다른 계정이 읽지 못하도록 사용자 폴더(`$HOME`) 안에서 실행하세요.
- 브라우저로 받았다면 먼저 `Unblock-File .\agentoscope.exe`로 차단을 푸세요.
- Windows에서 실행한 OpenCode만 수집합니다. WSL 안의 OpenCode는 WSL에서 Linux 방법으로 실행해야 수집됩니다.

**화면 열기**: 실행한 채로 다른 터미널의 같은 폴더에서 `./agentoscope url --config config.toml`을 실행하면 브라우저로 열 주소가 나옵니다. 끝낼 때는 실행한 터미널에서 Ctrl+C를 누르세요.

### config 파일

`config.toml`은 데이터(`data/`), 로그와 상태(`state/`), Plugin(`plugins/`)을 모두 내려받은 폴더 안에 두도록 설정되어 있습니다. 그래서 평소에 쓰는 agentoscope 데이터(`~/.local/share/agentoscope`)와 섞이지 않고, 폴더를 지우면 깨끗이 정리됩니다.

- `run`과 `url` 모두에 `--config`로 같은 파일을 넘기세요. `url`은 `state/`에서 접속 정보를 읽습니다.
- config의 상대 경로는 config 파일이 있는 폴더를 기준으로 합니다. 다른 폴더에서 실행해도 `--config <경로>/config.toml`로 넘기면 됩니다.
- `--config`를 빼면 기본 위치(`~/.config/agentoscope/config.toml`, 데이터는 `~/.local/share/agentoscope`)를 씁니다.
