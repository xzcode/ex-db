#!/usr/bin/env bash
set -euo pipefail
# B12 model fixtures only use uniquely named temporary databases on isolated
# loopback containers. They do not read saved application connections.
fixture="$(mktemp -d /tmp/exdb-b12.XXXXXXXX)"
prefix="$(basename "$fixture" | tr '[:upper:].' '[:lower:]-')"
container=''
cleanup(){
 if [[ -n "$container" ]]; then docker rm -f "$container" >/dev/null 2>&1 || true; fi
 rm -rf -- "$fixture"
}
trap cleanup EXIT
unset MYSQL_URL MARIADB_URL
export DB_EX_SCHEMA_MODEL_NATIVE=1
password='exdb-b12-isolated-fixture'
ready(){
 local client="$1" ok=0
 for _ in $(seq 1 90); do
  if docker exec "$container" "$client" -h 127.0.0.1 -uroot "-p$password" -Nse 'SELECT 1' >/dev/null 2>&1; then ok=1; break; fi
  sleep 1
 done
 [[ "$ok" == 1 ]] || { echo 'B12 SQL fixture failed to start'; docker logs --tail 25 "$container"; return 1; }
}
finish(){ docker rm -f "$container" >/dev/null; container=''; }
if [[ " ${DB_EX_B12_ENGINES:-mysql mariadb} " == *" mysql "* ]]; then
 container="$prefix-mysql"
 docker run -d --rm --name "$container" -p 127.0.0.1::3306 -e "MYSQL_ROOT_PASSWORD=$password" -e 'MYSQL_ROOT_HOST=%' "${DB_EX_B12_MYSQL_IMAGE:-mysql:8.4}" --innodb-buffer-pool-size=96M --max-connections=30 >/dev/null
 ready mysql
 port="$(docker port "$container" 3306/tcp | awk -F: 'NR==1{print $NF}')"
 export MYSQL_URL="mysql://root:$password@127.0.0.1:$port"
 node --import tsx --test tests/schema-model-native.test.ts
 unset MYSQL_URL
 finish
fi
if [[ " ${DB_EX_B12_ENGINES:-mysql mariadb} " == *" mariadb "* ]]; then
 container="$prefix-mariadb"
 docker run -d --rm --name "$container" -p 127.0.0.1::3306 -e "MARIADB_ROOT_PASSWORD=$password" -e 'MARIADB_ROOT_HOST=%' "${DB_EX_B12_MARIADB_IMAGE:-mariadb:11.4}" --innodb-buffer-pool-size=96M --max-connections=30 >/dev/null
 ready mariadb
 port="$(docker port "$container" 3306/tcp | awk -F: 'NR==1{print $NF}')"
 export MARIADB_URL="mysql://root:$password@127.0.0.1:$port"
 node --import tsx --test tests/schema-model-native.test.ts
 unset MARIADB_URL
 finish
fi
