#!/usr/bin/env python3
import datetime
import unittest
import xml.etree.ElementTree as ET

import release


class ReleaseTests(unittest.TestCase):
    def test_order_and_limits(self):
        self.assertEqual(release.number("2026.12.23.2"),261223002)
        self.assertLess(release.number("2099.12.31.999"),2100000000)
        self.assertLess(release.number("2026.12.31.999"),release.number("2027.01.01.1"))
        for invalid in ["2026.02.29.1","2026.12.23.0","2026.12.23.01","2026.12.23.1000",
                        "2026.12.23.1-beta","v2026.12.23.1","Bad"]:
            with self.assertRaises(ValueError):
                release.number(invalid)

    def test_fail_closed_on_collision(self):
        candidate = {"tag_name":"v" + release.VERSION, "draft":False, "prerelease":False}
        with self.assertRaises(ValueError):
            release.check_previous([candidate])
        with self.assertRaises(ValueError):
            release.check_previous([{**candidate, "draft":True}])
        current = datetime.datetime.strptime(release.VERSION.rsplit(".",1)[0],"%Y.%m.%d")
        tomorrow = "v" + (current + datetime.timedelta(days=1)).strftime("%Y.%m.%d") + ".1"
        future = {**candidate, "tag_name":tomorrow}
        with self.assertRaises(ValueError):
            release.check_previous([future])
        release.check_previous([{**future, "prerelease":True},{**candidate, "tag_name":"old-tag"}])

    def test_manifest_and_network(self):
        a = "{http://schemas.android.com/apk/res/android}"
        root = release.ROOT / "android"
        manifest = ET.parse(root / "AndroidManifest.xml").getroot()
        self.assertEqual(manifest.get("package"),release.APP_ID)
        application = manifest.find("application")
        self.assertEqual(application.get(a+"debuggable"),"false")
        self.assertEqual([node.get(a+"name") for node in application if node.get(a+"exported")=="true"],
                         [".MainActivity"])
        self.assertEqual({n.get(a+"name") for n in manifest.findall("uses-permission")},
                         {"android.permission.INTERNET","android.permission.REQUEST_INSTALL_PACKAGES"})
        network = ET.parse(root / "res/xml/network_security_config.xml")
        self.assertEqual(network.find("base-config").get("cleartextTrafficPermitted"), "false")
        self.assertEqual([domain.text for domain in network.findall(".//domain")],["127.0.0.1"])
        for path in (root / "res").rglob("*.xml"):
            ET.parse(path)

    def test_release_workflow_and_signing_boundaries(self):
        workflow = (release.ROOT / ".github/workflows/mobile.yml").read_text()
        self.assertEqual(workflow.split("\non:\n")[1].split("\n\n")[0].strip(),"workflow_dispatch:")
        publish = workflow.split("\n  publish:\n")[1]
        self.assertNotIn("checkout@",publish)
        self.assertNotIn("secrets.",publish)
        self.assertNotIn("--prerelease",workflow)
        self.assertEqual(workflow.count("contents: write"),1)
        for path in ("config.json",".git/config","android/app.jks","android/tools/key.p12",
                     "android/tools/LAYAIDER_KEYSTORE_PASSWORD.txt","android/release.apk"):
            self.assertFalse(release.update.managed(path),path)


if __name__ == "__main__":
    unittest.main()
