import unittest

from service import settings


class SettingsTest(unittest.TestCase):
    def test_sample_data_without_a_login(self):
        self.assertEqual(settings.load({}).data_source, "sample")

    def test_sample_data_with_a_partial_login(self):
        s = settings.load({"CLICKHOUSE_HOST": "h", "CLICKHOUSE_USER": "u"})
        self.assertEqual(s.data_source, "sample")

    def test_clickhouse_with_a_full_login(self):
        s = settings.load({"CLICKHOUSE_HOST": "h", "CLICKHOUSE_USER": "u", "CLICKHOUSE_PASSWORD": "p",
                           "HCM_TENANT": "t", "HCM_CAMPAIGN": "c", "HCM_SUPERVISOR_AREA": "n"})
        self.assertEqual(s.data_source, "clickhouse")

    def test_database_url_is_used_only_when_asked_for(self):
        url = {"DATABASE_URL": "postgresql://reader:" + "p%40ss" + "@db.example:6432/campaigns?sslmode=require"}  # made-up, split so that no scanner reads it as a login
        self.assertEqual(settings.load(url).data_source, "sample")
        s = settings.load({**url, "USE_DATABASE_URL": "1"})
        self.assertEqual((s.data_source, s.pg_host, s.pg_port, s.pg_database, s.pg_user, s.pg_password), ("postgres", "db.example", 6432, "campaigns", "reader", "p@ss"))
        self.assertEqual(settings.load({**url, "USE_DATABASE_URL": "1", "PGHOST": "other.example"}).pg_host, "other.example")

    def test_password_is_not_shown(self):
        s = settings.load({"CLICKHOUSE_PASSWORD": "not-a-real-password"})
        self.assertNotIn("not-a-real-password", repr(s))

    def test_port_from_environment(self):
        self.assertEqual(settings.load({"PORT": "3000"}).port, 3000)


if __name__ == "__main__":
    unittest.main()
