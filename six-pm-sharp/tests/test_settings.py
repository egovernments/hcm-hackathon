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

    def test_password_is_not_shown(self):
        s = settings.load({"CLICKHOUSE_PASSWORD": "not-a-real-password"})
        self.assertNotIn("not-a-real-password", repr(s))

    def test_port_from_environment(self):
        self.assertEqual(settings.load({"PORT": "3000"}).port, 3000)


if __name__ == "__main__":
    unittest.main()
