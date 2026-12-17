[mysqld]
bind-address=127.0.0.1
port={{mysqlPort}}
datadir="{{data}}/mysql/data"
basedir="{{root}}/bin/mysql"
pid-file="{{runtime}}/mysql/mysql.pid"
log-error="{{logs}}/mysql-error.log"
character-set-server=utf8mb4
collation-server=utf8mb4_unicode_ci
max_allowed_packet=64M
skip-name-resolve
mysqlx=0

[client]
host=127.0.0.1
port={{mysqlPort}}
default-character-set=utf8mb4
