@echo off
rem HR-Next 个人版数据备份:复制 SQLite 库文件(含 WAL 合并)
set BACKUP_DIR=%~dp0backups
if not exist "%BACKUP_DIR%" mkdir "%BACKUP_DIR%"
set TS=%date:~0,4%%date:~5,2%%date:~8,2%_%time:~0,2%%time:~3,2%
set TS=%TS: =0%
cd /d "%~dp0server\data"
copy /Y hrnext.db "%BACKUP_DIR%\hrnext_%TS%.db" >nul && echo 备份完成: %BACKUP_DIR%\hrnext_%TS%.db
