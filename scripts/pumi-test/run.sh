#!/usr/bin/env bash
# Run the Pumi branch with its API dependencies and a disposable PostgreSQL database.
set -euo pipefail
set +x

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
web_port=${PUMO_TEST_WEB_PORT:-5184}
api_port=${PUMO_TEST_API_PORT:-3301}

die() {
  printf '%s\n' "$1" >&2
  exit 1
}

for command in git tar node dotnet docker curl openssl; do
  command -v "$command" >/dev/null || die "Thiếu $command. Xem docs/guides/pumi-testing-guide.md."
done

# Check loopback ports before launching any process or test container.
node --input-type=module - "$web_port" "$api_port" <<'NODE'
import { createServer } from 'node:net';

const args = process.argv.slice(2);
const names = ['PUMO_TEST_WEB_PORT', 'PUMO_TEST_API_PORT'];
const ports = args.map(Number);
for (const [index, port] of ports.entries()) {
  if (!/^[1-9]\d{0,4}$/.test(args[index]) || port > 65535) {
    throw new Error(`${names[index]} phải là số nguyên từ 1 đến 65535.`);
  }
}
if (ports[0] === ports[1]) throw new Error('Cổng web và API phải khác nhau.');
for (const [index, port] of ports.entries()) {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', (error) => reject(new Error(`Không mở được ${names[index]}=${port}: ${error.code}.`)));
    server.listen(port, '127.0.0.1', resolve);
  });
  await new Promise((resolve) => server.close(resolve));
}
NODE

[[ -d "$root/node_modules" && -f "$root/apps/web/node_modules/vite/bin/vite.js" ]] ||
  die 'Thiếu dependencies frontend. Chạy pnpm install --frozen-lockfile từ thư mục gốc trước.'
docker info >/dev/null 2>&1 || die 'Docker chưa chạy hoặc terminal chưa có quyền dùng Docker.'
docker image inspect postgres:18 >/dev/null 2>&1 || die 'Thiếu image postgres:18. Chuẩn bị image trước khi chạy.'

# Use the exact dependency revisions tested together with Pumi. The source checkout is read-only.
baseline=a92bff6c00ba5eee3906cac5928293945687eeed
identity=8f16832bf22f30eafe698f081463907af76a8250
recurring_notifications=7cab1c841d39641e6bd17953afd64440bee60510
for revision in "$baseline" "$identity" "$recurring_notifications"; do
  git -C "$root" cat-file -e "$revision^{commit}" 2>/dev/null ||
    die 'Thiếu commit tích hợp. Fetch main, Identity và Recurring/Notifications theo hướng dẫn.'
done

identity_paths=(
  apps/Program.cs
  apps/modules/Identity/Identity.API/IdentityEndpoints.cs
  apps/modules/Identity/Identity.Application/IdentityUseCases.cs
)
recurring_notifications_paths=(
  apps/modules/Notifications/Notifications.Application/NotificationUseCases.cs
  apps/modules/Notifications/Notifications.Infrastructure/NotificationsInfrastructure.cs
  apps/modules/Recurring/Recurring.Application/RecurringUseCases.cs
  apps/modules/Recurring/Recurring.Infrastructure/RecurringInfrastructure.cs
)

check_dependency_files() {
  local revision=$1
  shift
  git -C "$root" diff --quiet "$baseline" HEAD -- "$@" ||
    git -C "$root" diff --quiet "$revision" HEAD -- "$@" ||
    die 'Checkout đã thay đổi file tích hợp. Cần đối chiếu các module phụ thuộc trước khi chạy bản test này.'
}
check_dependency_files "$identity" "${identity_paths[@]}"
check_dependency_files "$recurring_notifications" "${recurring_notifications_paths[@]}"

gemini_key=${Pumi__GeminiKey:-}
gemini_model=${Pumi__GeminiModel:-gemini-3.5-flash-lite}
unset Pumi__GeminiKey
if [[ -z "$gemini_key" ]]; then
  read -rsp 'Gemini API key: ' gemini_key || die 'Cần Gemini API key để chạy bản test.'
  printf '\n'
fi
[[ -n "${gemini_key//[[:space:]]/}" ]] || die 'Cần Gemini API key để chạy bản test.'

workspace=$(mktemp -d "${TMPDIR:-/tmp}/pumo-pumi.XXXXXXXX")
db_id=
api_pid=
web_pid=

cleanup() {
  local status=$? pid
  for pid in "$web_pid" "$api_pid"; do
    if [[ -n "$pid" ]]; then
      kill "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
  if [[ -n "$db_id" ]]; then
    docker stop "$db_id" >/dev/null 2>&1 || true
  fi
  case "$status" in
    0|130|143) rm -rf -- "$workspace" ;;
    *) printf 'Xem log trong %s\n' "$workspace" >&2 ;;
  esac
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

git -C "$root" archive HEAD -- apps global.json tsconfig.base.json | tar -xf - -C "$workspace"
git -C "$root" archive "$identity" -- "${identity_paths[@]}" | tar -xf - -C "$workspace"
git -C "$root" archive "$recurring_notifications" -- "${recurring_notifications_paths[@]}" | tar -xf - -C "$workspace"
ln -s "$root/node_modules" "$workspace/node_modules"
ln -s "$root/apps/web/node_modules" "$workspace/apps/web/node_modules"
mkdir -p "$workspace/scripts/pumi-test"
cp "$root/scripts/pumi-test/Seed.csproj" "$root/scripts/pumi-test/Program.cs" "$workspace/scripts/pumi-test/"

cd "$workspace"
printf 'Đang build backend với model %s. Log trong %s\n' "$gemini_model" "$workspace"
dotnet build scripts/pumi-test/Seed.csproj --nologo >build.log 2>&1 || die 'Build backend thất bại.'

db_password=$(openssl rand -hex 16)
db_id=$(POSTGRES_PASSWORD="$db_password" docker run --detach --rm --pull=never \
  --publish 127.0.0.1::5432 --env POSTGRES_USER=pumo --env POSTGRES_DB=pumo_live_test \
  --env POSTGRES_PASSWORD postgres:18)
db_port=$(docker port "$db_id" 5432/tcp)
connection="Host=127.0.0.1;Port=${db_port##*:};Database=pumo_live_test;Username=pumo;Password=$db_password"

wait_for() {
  local deadline=$((SECONDS + 60))
  until "$@" >/dev/null 2>&1; do
    (( SECONDS < deadline )) || return 1
    sleep 1
  done
}

wait_for docker exec "$db_id" pg_isready -h 127.0.0.1 -U pumo -d pumo_live_test ||
  die 'PostgreSQL test chưa sẵn sàng.'

api_url="http://127.0.0.1:$api_port"
web_url="http://127.0.0.1:$web_port"
# Start the API with an explicit environment so local user-secrets and other services stay out of the test.
(
  cd "$workspace/apps"
  signing_key=$(openssl rand -base64 32)
  exec env -i PATH="$PATH" HOME="$HOME" DOTNET_ROOT="${DOTNET_ROOT:-}" \
    ASPNETCORE_ENVIRONMENT=Production DOTNET_ENVIRONMENT=Production \
    HOST=127.0.0.1 PORT="$api_port" Database__MigrateOnStartup=true \
    ConnectionStrings__Pumo="$connection" Identity__SigningKey="$signing_key" \
    Pumi__GeminiKey="$gemini_key" Pumi__GeminiModel="$gemini_model" \
    dotnet bin/Debug/net10.0/Pumo.Api.dll
) >api.log 2>&1 &
api_pid=$!
unset gemini_key

wait_for curl -fsS --max-time 1 "$api_url/health" || die 'API test chưa sẵn sàng.'
ConnectionStrings__Pumo="$connection" dotnet scripts/pumi-test/bin/Debug/net10.0/Seed.dll >seed.log 2>&1 ||
  die 'Tạo tài khoản hoặc dữ liệu test thất bại.'

(
  cd "$workspace/apps/web"
  export VITE_PUMO_API_MODE=true VITE_PUMO_API_BASE_URL= VITE_BASE_PATH=/Pumo/
  export PUMO_API_TARGET="$api_url"
  exec node --input-type=module - "$web_port" "$workspace/vite-cache" <<'NODE'
import { createServer } from 'vite';

const server = await createServer({
  configLoader: 'runner',
  cacheDir: process.argv[3],
  server: { host: '127.0.0.1', port: Number(process.argv[2]), strictPort: true },
});
await server.listen();
server.printUrls();
NODE
) >web.log 2>&1 &
web_pid=$!

wait_for curl -fsS --max-time 1 "$web_url/Pumo/" || die 'Web test chưa sẵn sàng.'
cat seed.log
printf 'Mở %s/Pumo/#/login\n' "$web_url"
printf '%s\n' 'Giữ terminal mở. Ctrl+C dừng bản test và xóa PostgreSQL tạm.'
while kill -0 "$api_pid" 2>/dev/null && kill -0 "$web_pid" 2>/dev/null; do
  sleep 1
done
die 'Một tiến trình test đã dừng.'
