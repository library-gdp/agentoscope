<!-- agentoscope-pr-build -->
## 빌드 결과물

커밋 `${SHORT_SHA}`을 빌드했습니다([실행 기록](${RUN_URL})). 내려받으려면 GitHub에 로그인해야 합니다.

| 플랫폼 | 다운로드 |
|---|---|
| Linux x64 | [agentoscope-linux-x64](${URL_LINUX_X64}) |
| Linux arm64 | [agentoscope-linux-arm64](${URL_LINUX_ARM64}) |
| macOS arm64 | [agentoscope-darwin-arm64](${URL_DARWIN_ARM64}) |
| Plugin | [agentoscope-plugins](${URL_PLUGINS}) |

### 실행 방법

실행한 뒤 다른 터미널에서 같은 파일로 `url`을 실행하면 브라우저로 열 주소가 나옵니다.

**Linux**

```sh
ARCH=x64   # arm64 기기는 ARCH=arm64
gh run download ${RUN_ID} -R ${REPO} -n agentoscope-linux-$ARCH -n agentoscope-plugins
chmod +x agentoscope-linux-$ARCH/agentoscope-linux-$ARCH
mkdir -p ~/.local/share/agentoscope/plugins && cp agentoscope-plugins/opencode.js ~/.local/share/agentoscope/plugins/
./agentoscope-linux-$ARCH/agentoscope-linux-$ARCH run
```

**macOS (Apple Silicon)**

```sh
gh run download ${RUN_ID} -R ${REPO} -n agentoscope-darwin-arm64 -n agentoscope-plugins
chmod +x agentoscope-darwin-arm64/agentoscope-darwin-arm64
mkdir -p ~/.local/share/agentoscope/plugins && cp agentoscope-plugins/opencode.js ~/.local/share/agentoscope/plugins/
./agentoscope-darwin-arm64/agentoscope-darwin-arm64 run
```

브라우저로 받았다면 먼저 `xattr -d com.apple.quarantine agentoscope-darwin-arm64`로 격리 표시를 지우세요.

**Windows**

Windows용 실행 파일은 없습니다(지원 플랫폼이 아님). WSL2에서 위의 Linux 방법을 그대로 따르세요. WSL이 없으면 관리자 PowerShell에서 `wsl --install`로 설치합니다. WSL 안에서 실행하는 에이전트만 수집합니다.
