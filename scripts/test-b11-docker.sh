#!/usr/bin/env bash
set -euo pipefail
# B11 exercises only temporary containers bound to random loopback ports.
# No user's connection configuration, production data, or global server setting.
fixture="$(mktemp -d /tmp/exdb-b11.XXXXXXXX)"
prefix="$(basename "$fixture" | tr '[:upper:].' '[:lower:]-')"
container=''
cleanup(){
 if [[ -n "$container" ]]; then docker rm -f "$container" >/dev/null 2>&1 || true; fi
 rm -rf -- "$fixture"
}
trap cleanup EXIT
unset MYSQL_URL MARIADB_URL MONGODB_URL REDIS_URL CLICKHOUSE_URL
export DB_EX_MYSQL_ADVANCED_NATIVE=1 DB_EX_ACTIVITY_NATIVE=1 DB_EX_DATA_SEARCH_NATIVE=1
password='exdb-b11-isolated-fixture'
run_tests(){
 case "${DB_EX_B11_SUITE:-all}" in
  all) node --import tsx --test tests/mysql-advanced-native.test.ts tests/server-activity.native.test.ts tests/data-search-native.test.ts ;;
  advanced) node --import tsx --test tests/mysql-advanced-native.test.ts ;;
  activity) node --import tsx --test tests/server-activity.native.test.ts ;;
  search) node --import tsx --test tests/data-search-native.test.ts ;;
  *) echo 'Unknown B11 native suite'; return 2 ;;
 esac
}
finish(){ docker rm -f "$container" >/dev/null; container=''; }
ready_sql(){
 local client="$1" ok=0
 for _ in $(seq 1 90); do
  if docker exec "$container" "$client" -h 127.0.0.1 -uroot "-p$password" -Nse 'SELECT 1' >/dev/null 2>&1; then ok=1; break; fi
  sleep 1
 done
 [[ "$ok" == 1 ]] || { echo 'SQL fixture failed to start'; docker logs --tail 25 "$container"; return 1; }
}
if [[ " ${DB_EX_B11_ENGINES:-mysql mariadb mongodb redis clickhouse} " == *" mysql "* ]]; then
container="$prefix-mysql"
docker run -d --rm --name "$container" -p 127.0.0.1::3306 -e "MYSQL_ROOT_PASSWORD=$password" -e 'MYSQL_ROOT_HOST=%' "${DB_EX_B11_MYSQL_IMAGE:-mysql:8.4}" --innodb-buffer-pool-size=96M --max-connections=30 >/dev/null
ready_sql mysql
port="$(docker port "$container" 3306/tcp | awk -F: 'NR==1{print $NF}')"
export MYSQL_URL="mysql://root:$password@127.0.0.1:$port"
run_tests
unset MYSQL_URL
finish
fi
if [[ " ${DB_EX_B11_ENGINES:-mysql mariadb mongodb redis clickhouse} " == *" mariadb "* ]]; then
container="$prefix-mariadb"
docker run -d --rm --name "$container" -p 127.0.0.1::3306 -e "MARIADB_ROOT_PASSWORD=$password" -e 'MARIADB_ROOT_HOST=%' "${DB_EX_B11_MARIADB_IMAGE:-mariadb:11.4}" --innodb-buffer-pool-size=96M --max-connections=30 >/dev/null
ready_sql mariadb
port="$(docker port "$container" 3306/tcp | awk -F: 'NR==1{print $NF}')"
export MARIADB_URL="mysql://root:$password@127.0.0.1:$port"
run_tests
unset MARIADB_URL
finish
fi
if [[ " ${DB_EX_B11_ENGINES:-mysql mariadb mongodb redis clickhouse} " == *" mongodb "* ]]; then
container="$prefix-mongo"
docker run -d --rm --name "$container" -p 127.0.0.1::27017 "${DB_EX_B11_MONGO_IMAGE:-mongo:7}" --bind_ip_all --wiredTigerCacheSizeGB 0.25 >/dev/null
ok=0
for _ in $(seq 1 60); do
 if docker exec "$container" mongosh --quiet --eval 'db.adminCommand({ping:1})' >/dev/null 2>&1; then ok=1; break; fi
 sleep 1
done
[[ "$ok" == 1 ]] || { echo 'MongoDB fixture failed to start'; exit 1; }
port="$(docker port "$container" 27017/tcp | awk -F: 'NR==1{print $NF}')"
export MONGODB_URL="mongodb://127.0.0.1:$port"
run_tests
unset MONGODB_URL
finish
fi
if [[ " ${DB_EX_B11_ENGINES:-mysql mariadb mongodb redis clickhouse} " == *" redis "* ]]; then
container="$prefix-redis"
docker run -d --rm --name "$container" -p 127.0.0.1::6379 "${DB_EX_B11_REDIS_IMAGE:-redis:7}" --save '' --appendonly no >/dev/null
ok=0
for _ in $(seq 1 30); do
 if docker exec "$container" redis-cli ping >/dev/null 2>&1; then ok=1; break; fi
 sleep 1
done
[[ "$ok" == 1 ]] || { echo 'Redis fixture failed to start'; exit 1; }
port="$(docker port "$container" 6379/tcp | awk -F: 'NR==1{print $NF}')"
export REDIS_URL="redis://127.0.0.1:$port"
run_tests
unset REDIS_URL
finish
fi
if [[ " ${DB_EX_B11_ENGINES:-mysql mariadb mongodb redis clickhouse} " == *" clickhouse "* ]]; then
container="$prefix-clickhouse"
docker run -d --rm --name "$container" -p 127.0.0.1::8123 --ulimit nofile=262144:262144 -e CLICKHOUSE_USER=dbex -e "CLICKHOUSE_PASSWORD=$password" -e CLICKHOUSE_DEFAULT_ACCESS_MANAGEMENT=1 "${DB_EX_B11_CLICKHOUSE_IMAGE:-clickhouse/clickhouse-server:25.8}" >/dev/null
ok=0
for _ in $(seq 1 90); do
 if docker exec "$container" clickhouse-client --user dbex --password "$password" --query 'SELECT 1' >/dev/null 2>&1; then ok=1; break; fi
 sleep 1
done
[[ "$ok" == 1 ]] || { echo 'ClickHouse fixture failed to start'; exit 1; }
port="$(docker port "$container" 8123/tcp | awk -F: 'NR==1{print $NF}')"
export CLICKHOUSE_URL="http://dbex:$password@127.0.0.1:$port"
run_tests
unset CLICKHOUSE_URL
finish
fi
