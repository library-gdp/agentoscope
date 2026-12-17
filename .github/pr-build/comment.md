<!-- agentoscope-pr-build -->
## 빌드 결과물

커밋 `${SHORT_SHA}`을 빌드했습니다([실행 기록](${RUN_URL})). 내려받으려면 GitHub에 로그인해야 합니다. 각 묶음에는 실행 파일(`agentoscope`), `config.toml`, `plugins/opencode.js`가 들어 있습니다.

| 플랫폼 | 다운로드 |
|---|---|
| Linux x64 | [agentoscope-linux-x64](${URL_LINUX_X64}) |
| Linux arm64 | [agentoscope-linux-arm64](${URL_LINUX_ARM64}) |
| macOS arm64 | [agentoscope-darwin-arm64](${URL_DARWIN_ARM64}) |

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

**Windows**

Windows용 실행 파일은 없습니다(지원 플랫폼이 아님). WSL2에서 위의 Linux 방법을 그대로 따르세요. WSL이 없으면 관리자 PowerShell에서 `wsl --install`로 설치합니다. WSL 안에서 실행하는 에이전트만 수집합니다.

**화면 열기**: 실행한 채로 다른 터미널의 같은 폴더에서 `./agentoscope url --config config.toml`을 실행하면 브라우저로 열 주소가 나옵니다.

### config 파일

`config.toml`은 데이터(`data/`), 로그와 상태(`state/`), Plugin(`plugins/`)을 모두 내려받은 폴더 안에 두도록 설정되어 있습니다. 그래서 평소에 쓰는 agentoscope 데이터(`~/.local/share/agentoscope`)와 섞이지 않고, 폴더를 지우면 깨끗이 정리됩니다.

- `run`과 `url` 모두에 `--config`로 같은 파일을 넘기세요. `url`은 `state/`에서 접속 정보를 읽습니다.
- config의 상대 경로는 config 파일이 있는 폴더를 기준으로 합니다. 다른 폴더에서 실행해도 `--config <경로>/config.toml`로 넘기면 됩니다.
- `--config`를 빼면 기본 위치(`~/.config/agentoscope/config.toml`, 데이터는 `~/.local/share/agentoscope`)를 씁니다.
