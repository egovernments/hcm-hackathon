# Airflow for the team's sandbox: every Airflow part in one container ("airflow standalone").
FROM apache/airflow:3.0.6

RUN pip install --no-cache-dir "apache-airflow==3.0.6" clickhouse-connect==0.8.15

# Tasks send their status to the API server in this same container. Without this, Airflow
# derives the address from AIRFLOW__API__BASE_URL and goes out through the public address.
ENV AIRFLOW__CORE__EXECUTION_API_SERVER_URL=http://localhost:8080/execution/ \
    AIRFLOW__CORE__LOAD_EXAMPLES=False \
    AIRFLOW__CORE__DAGS_ARE_PAUSED_AT_CREATION=True

COPY --chown=airflow:root start.sh /opt/airflow/start.sh
COPY --chown=airflow:root dags/ /opt/airflow/dags/

CMD ["bash", "/opt/airflow/start.sh"]
