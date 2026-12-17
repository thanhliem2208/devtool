<?php
$cfg['blowfish_secret'] = '{{pmaSecret}}';
$i = 1;
$cfg['Servers'][$i]['auth_type'] = 'cookie';
$cfg['Servers'][$i]['host'] = '127.0.0.1';
$cfg['Servers'][$i]['port'] = '{{mysqlPort}}';
$cfg['Servers'][$i]['AllowNoPassword'] = true;
$cfg['TempDir'] = '{{pmaTemp}}';
