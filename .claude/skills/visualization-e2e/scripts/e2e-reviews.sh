#!/usr/bin/env bash
# PR에 이 Skill이 남긴 Review(본문이 <!-- visualization-e2e sha=<sha> -->로 시작하고 내가 쓴 것)를 다룹니다.
#
# 사용법:
#   e2e-reviews.sh last <PR 번호>
#       가장 최근 Review의 sha와 URL을 {"sha":"...","url":"..."}로 출력합니다. 없으면 아무것도 출력하지 않습니다.
#   e2e-reviews.sh supersede <PR 번호>
#       가장 최근 Review를 뺀 나머지 중 아직 접히지 않은 것마다, 본문의 표식 아래에
#       가장 최근 Review를 가리키는 "Superseded by" 줄을 넣고 OUTDATED로 접습니다.
#       접은 Review의 URL을 한 줄씩 출력합니다.
# 환경 변수:
#   E2E_REPO    <owner>/<repo> (기본값은 gh repo view로 알아냄)
set -euo pipefail

die() {
    echo "e2e-reviews: $*" >&2
    exit 1
}

[[ $# -eq 2 ]] || die "usage: e2e-reviews.sh last|supersede <pr-number>"
command=$1
pr=$2
[[ $pr =~ ^[0-9]+$ ]] || die "PR number must be digits: $pr"

repo=${E2E_REPO:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}
owner=${repo%%/*}
name=${repo#*/}

# 오래된 것부터 최근 것 순서입니다. PR 하나의 Review가 100개를 넘으면 그보다 오래된 것은 보지 않습니다.
reviews=$(gh api graphql \
    -f query='query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        pullRequest(number: $number) {
          reviews(last: 100) { nodes { id url body isMinimized viewerDidAuthor } }
        }
      }
    }' \
    -F owner="$owner" -F name="$name" -F number="$pr" \
    --jq '[.data.repository.pullRequest.reviews.nodes[]
           | select(.viewerDidAuthor)
           | . + {sha: (.body | capture("^<!-- visualization-e2e sha=(?<sha>[0-9a-f]{40}) -->").sha? // null)}
           | select(.sha != null)]')

case $command in
last)
    jq -c 'if length > 0 then .[-1] | {sha, url} else empty end' <<<"$reviews"
    ;;
supersede)
    count=$(jq 'length' <<<"$reviews")
    ((count > 1)) || exit 0
    latest_url=$(jq -r '.[-1].url' <<<"$reviews")
    latest_sha=$(jq -r '.[-1].sha[:12]' <<<"$reviews")
    note="> **Superseded by [\`$latest_sha\`]($latest_url).** This review is outdated."

    jq -c '.[:-1][] | select(.isMinimized | not) | {id, url, body}' <<<"$reviews" |
        while IFS= read -r review; do
            id=$(jq -r '.id' <<<"$review")
            url=$(jq -r '.url' <<<"$review")
            # 표식은 첫 줄에 그대로 두어야 다음 실행에서도 이 Review를 찾을 수 있습니다.
            body=$(jq -r --arg note "$note" '.body | (split("\n") | .[0]) + "\n" + $note + "\n\n" + (split("\n") | .[1:] | join("\n"))' <<<"$review")
            gh api graphql \
                -f query='mutation($id: ID!, $body: String!) {
                  updatePullRequestReview(input: {pullRequestReviewId: $id, body: $body}) { pullRequestReview { id } }
                }' \
                -f id="$id" -f body="$body" >/dev/null
            gh api graphql \
                -f query='mutation($id: ID!) {
                  minimizeComment(input: {subjectId: $id, classifier: OUTDATED}) { minimizedComment { isMinimized } }
                }' \
                -f id="$id" >/dev/null
            echo "$url"
        done
    ;;
*)
    die "unknown command: $command"
    ;;
esac
