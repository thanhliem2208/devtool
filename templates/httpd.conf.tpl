ServerRoot "{{root}}/bin/apache/apache24"
Listen 127.0.0.1:{{apachePort}}
ServerName localhost:{{apachePort}}
LoadModule actions_module "{{root}}/bin/apache/apache24/modules/mod_actions.so"
LoadModule alias_module "{{root}}/bin/apache/apache24/modules/mod_alias.so"
LoadModule authz_core_module "{{root}}/bin/apache/apache24/modules/mod_authz_core.so"
LoadModule authz_host_module "{{root}}/bin/apache/apache24/modules/mod_authz_host.so"
LoadModule dir_module "{{root}}/bin/apache/apache24/modules/mod_dir.so"
LoadModule env_module "{{root}}/bin/apache/apache24/modules/mod_env.so"
LoadModule fcgid_module "{{root}}/bin/mod_fcgid/mod_fcgid.so"
LoadModule headers_module "{{root}}/bin/apache/apache24/modules/mod_headers.so"
LoadModule log_config_module "{{root}}/bin/apache/apache24/modules/mod_log_config.so"
LoadModule mime_module "{{root}}/bin/apache/apache24/modules/mod_mime.so"
LoadModule rewrite_module "{{root}}/bin/apache/apache24/modules/mod_rewrite.so"
LoadModule setenvif_module "{{root}}/bin/apache/apache24/modules/mod_setenvif.so"
TypesConfig "{{root}}/bin/apache/apache24/conf/mime.types"
PidFile "{{runtime}}/apache/httpd.pid"
ErrorLog "{{logs}}/apache-error.log"
LogLevel warn
LogFormat "%h %l %u %t \"%r\" %>s %b" common
CustomLog "{{logs}}/apache-access.log" common
DocumentRoot "{{www}}"
<Directory "{{www}}">
    AllowOverride All
    Options Indexes FollowSymLinks ExecCGI
    Require all granted
</Directory>
DirectoryIndex index.php index.html
Alias /phpmyadmin/ "{{root}}/bin/phpmyadmin/"
<Directory "{{root}}/bin/phpmyadmin">
    Options FollowSymLinks ExecCGI
    AllowOverride None
    Require local
</Directory>
AddHandler fcgid-script .php
FcgidWrapper "\"{{phpRuntimeDir}}/php-cgi.exe\" -c \"{{phpRuntimeDir}}/php.ini\"" .php
FcgidInitialEnv PHPRC "{{phpRuntimeDir}}"
FcgidInitialEnv PHP_FCGI_MAX_REQUESTS 1000
FcgidMaxRequestsPerProcess 1000
FcgidMaxRequestLen 1073741824
FcgidIOTimeout 300
FcgidBusyTimeout 300
FcgidConnectTimeout 300
FcgidMaxProcesses 12
FcgidMaxProcessesPerClass 3
FcgidIdleTimeout 120
FcgidProcessLifeTime 600
FcgidPassHeader Authorization
ThreadsPerChild 16
MaxConnectionsPerChild 0
EnableSendfile Off
EnableMMAP Off
AcceptFilter http none
<IfModule mod_rewrite.c>
    RewriteEngine On
</IfModule>
IncludeOptional "{{runtime}}/apache/vhosts.conf"
