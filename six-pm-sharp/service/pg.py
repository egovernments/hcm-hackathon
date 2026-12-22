"""Runs read-only queries on the shared Postgres database. The one module that needs a driver (pg8000)."""
import ssl


class DriverMissing(RuntimeError):
    pass


def runner(settings):
    """Returns run(sql, params) -> rows. Opens a connection for each call and closes it."""
    try:
        import pg8000.native as pg
    except ImportError as e:
        raise DriverMissing("A database login is set but the pg8000 driver is not installed. Run: pip install -r requirements.txt") from e

    def run(sql, params):
        context = None
        if settings.pg_sslmode != "disable":
            context = ssl.create_default_context()
            # The shared database asks for SSL mode 'require': encrypted, without checking the certificate.
            context.check_hostname = False
            context.verify_mode = ssl.CERT_NONE  # noqa: S502
        con = pg.Connection(settings.pg_user, host=settings.pg_host, port=settings.pg_port, database=settings.pg_database,
                            password=settings.pg_password, ssl_context=context, timeout=30)
        try:
            con.run("SET default_transaction_read_only = on")
            con.run("SET statement_timeout = 60000")
            return con.run(sql, **params)
        finally:
            con.close()

    return run
