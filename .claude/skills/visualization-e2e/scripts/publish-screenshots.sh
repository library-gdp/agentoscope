#!/usr/bin/env bash
# 스크린샷을 orphan 브랜치 e2e-screenshots의 pr-<PR 번호>/<짧은 sha>/ 아래에 올리고,
# 올린 파일마다 raw.githubusercontent.com URL을 한 줄씩 출력합니다.
#
# 작업 트리와 지금 브랜치는 건드리지 않습니다. 임시 index 파일로 커밋을 만들어 바로 push합니다.
#
# 사용법: publish-screenshots.sh <PR 번호> <스크린샷 디렉터리>
# 환경 변수:
#   E2E_REMOTE  push할 remote (기본값 origin)
#   E2E_REPO    <owner>/<repo> (기본값은 gh repo view로 알아냄)
set -euo pipefail

die() {
    echo "publish-screenshots: $*" >&2
    exit 1
}

[[ $# -eq 2 ]] || die "usage: publish-screenshots.sh <pr-number> <screenshot-directory>"
pr=$1
source_directory=$2
[[ $pr =~ ^[0-9]+$ ]] || die "PR number must be digits: $pr"
[[ -d $source_directory ]] || die "not a directory: $source_directory"

shopt -s nullglob
files=("$source_directory"/*.png)
((${#files[@]} > 0)) || die "no .png files in $source_directory"
for file in "${files[@]}"; do
    [[ $(basename "$file") =~ ^[A-Za-z0-9._-]+$ ]] || die "file name must be [A-Za-z0-9._-]: $file"
done

remote=${E2E_REMOTE:-origin}
repo=${E2E_REPO:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}
branch=e2e-screenshots
sha=$(git rev-parse --short=12 HEAD)
full_sha=$(git rev-parse HEAD)
folder="pr-$pr/$sha"

index=$(mktemp)
trap 'rm -f "$index"' EXIT

pushed=false
for attempt in 1 2 3; do
    parent=
    if git ls-remote --exit-code --heads "$remote" "$branch" >/dev/null; then
        git fetch -q "$remote" "+refs/heads/$branch:refs/remotes/$remote/$branch"
        parent=$(git rev-parse "refs/remotes/$remote/$branch")
    else
        status=$?
        # 2는 브랜치가 없다는 뜻입니다. 그 밖의 값은 remote에 닿지 못한 것입니다.
        [[ $status -eq 2 ]] || die "cannot reach $remote"
    fi

    rm -f "$index"
    if [[ -n $parent ]]; then
        GIT_INDEX_FILE=$index git read-tree "$parent"
    else
        GIT_INDEX_FILE=$index git read-tree --empty
    fi
    # 같은 커밋을 다시 찍었으면 이전 스크린샷을 바꿉니다.
    GIT_INDEX_FILE=$index git rm -r -q --cached --ignore-unmatch -- "$folder"
    for file in "${files[@]}"; do
        blob=$(git hash-object -w -- "$file")
        GIT_INDEX_FILE=$index git update-index --add --cacheinfo "100644,$blob,$folder/$(basename "$file")"
    done
    tree=$(GIT_INDEX_FILE=$index git write-tree)

    message=$(printf 'chore: add E2E screenshots for PR #%s at %s\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' "$pr" "$full_sha")
    if [[ -n $parent ]]; then
        commit=$(git commit-tree "$tree" -p "$parent" -m "$message")
    else
        commit=$(git commit-tree "$tree" -m "$message")
    fi

    if git push -q "$remote" "$commit:refs/heads/$branch"; then
        pushed=true
        break
    fi
    echo "publish-screenshots: push rejected (attempt $attempt); retrying" >&2
done
$pushed || die "could not push to $remote/$branch"

for file in "${files[@]}"; do
    echo "https://raw.githubusercontent.com/$repo/$branch/$folder/$(basename "$file")"
done
