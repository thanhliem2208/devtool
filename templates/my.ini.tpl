[mysqld]
bind-address=127.0.0.1
port={{mysqlPort}}
datadir={{data}}/mariadb/data
basedir={{root}}/bin/mariadb
pid-file={{runtime}}/mariadb/mariadb.pid
log-error={{logs}}/mariadb-error.log
character-set-server=utf8mb4
collation-server=utf8mb4_unicode_ci
max_allowed_packet=64M
skip-name-resolve

[client]
host=127.0.0.1
port={{mysqlPort}}
default-character-set=utf8mb4
