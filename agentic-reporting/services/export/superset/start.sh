set -e
superset db upgrade
superset fab create-admin --username admin --firstname Demo --lastname Admin --email admin@example.invalid --password "$(cat /secrets/superset_admin)" || true
superset init
exec gunicorn -w 2 --threads 8 --timeout 90 -b 0.0.0.0:8088 "superset.app:create_app()"
