<?php
header('Content-Type: text/plain; charset=utf-8');
echo "MyStack\n";
echo 'PHP ' . PHP_VERSION . "\n";
if (function_exists('mysqli_connect')) {
    $connection = @mysqli_connect('127.0.0.1', 'root', '', '', {{mysqlPort}});
    echo $connection ? "MariaDB connected\n" : "MariaDB unavailable\n";
    if ($connection) mysqli_close($connection);
} else {
    echo "mysqli extension unavailable\n";
}
echo "Document root: " . __DIR__ . "\n";
