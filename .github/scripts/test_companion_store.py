import json
import unittest
from io import BytesIO
from unittest.mock import patch
from zipfile import ZipFile

import companion_store as store


def package(version="0.16.0"):
    data = BytesIO()
    with ZipFile(data, "w") as archive:
        archive.writestr("manifest.json", json.dumps({"version": version}))
    return data.getvalue()


def status(**extra):
    return {
        "publishedItemRevisionStatus": {
            "state": "PUBLISHED",
            "distributionChannels": [{"crxVersion": "0.9.9"}, {"crxVersion": "0.15.0"}],
        },
        **extra,
    }


class StoreTest(unittest.TestCase):
    def setUp(self):
        self.api = self.enterContext(patch.object(store, "HTTPSConnection")).return_value
        self.enterContext(patch.dict(store.os.environ, {
            "CWS_PUBLISHER_ID": "publisher-123", "CWS_ACCESS_TOKEN": "dummy",
        }))
        self.enterContext(patch.object(store.time, "sleep"))

    def responses(self, *bodies):
        def response(body):
            data = BytesIO(json.dumps({"itemId": store.ITEM, **body}).encode())
            data.status = 200
            return data
        self.api.getresponse.side_effect = map(response, bodies)

    def test_check_only(self):
        self.responses(status())
        self.assertIn("read-only", store.release(package(), False))
        self.api.request.assert_called_once_with(
            "GET", f"/v2/publishers/publisher-123/items/{store.ITEM}:fetchStatus",
            None, {"Authorization": "Bearer dummy"},
        )

    def test_submit_zip_for_review_and_automatic_publication(self):
        self.responses(status(), {"uploadState": "SUCCEEDED", "crxVersion": "0.16.0"},
                       {"state": "PENDING_REVIEW"})
        data = package()
        self.assertIn("PENDING_REVIEW", store.release(data, True))
        _, upload, publish = self.api.request.call_args_list
        path = f"/v2/publishers/publisher-123/items/{store.ITEM}"
        self.assertEqual(upload.args[:3], ("POST", f"/upload{path}:upload", data))
        self.assertEqual(upload.args[3]["Content-Type"], "application/zip")
        self.assertEqual(publish.args[:2], ("POST", f"{path}:publish"))
        self.assertEqual(json.loads(publish.args[2]), {
            "publishType": "DEFAULT_PUBLISH", "blockOnWarnings": True,
        })

    def test_poll_async_upload_before_publish(self):
        self.responses(status(), {"uploadState": "IN_PROGRESS"},
                       status(lastAsyncUploadState="IN_PROGRESS"),
                       status(lastAsyncUploadState="SUCCEEDED"), {"state": "PUBLISHED"})
        self.assertIn("PUBLISHED", store.release(package(), True))
        self.assertEqual([call.args[0] for call in self.api.request.call_args_list],
                         ["GET", "POST", "GET", "GET", "POST"])

    def test_stop_before_upload(self):
        for version in ("0.10.0", "0.15", "0.15.0.0", "0.16.00", "0.65536"):
            with self.subTest(version=version):
                self.responses(status())
                with self.assertRaises(ValueError):
                    store.release(package(version), True)
        for blocked in (
            status(itemId="other"), status(warned=True), status(takenDown=True), {},
            status(lastAsyncUploadState="IN_PROGRESS"),
            status(submittedItemRevisionStatus={"state": "PENDING_REVIEW"}),
            status(submittedItemRevisionStatus={"state": "STAGED"}),
        ):
            with self.subTest(status=blocked):
                self.responses(blocked)
                with self.assertRaises(RuntimeError):
                    store.release(package(), True)
        self.assertTrue(all(call.args[0] == "GET" for call in self.api.request.call_args_list))

    def test_stop_before_publish(self):
        for upload in (
            [{"uploadState": "SUCCEEDED", "crxVersion": "0.17.0"}],
            [{"uploadState": "FAILED"}],
            [{"uploadState": "IN_PROGRESS"}, status(lastAsyncUploadState="FAILED")],
            [{"uploadState": "IN_PROGRESS"}] + [status(lastAsyncUploadState="IN_PROGRESS")] * 30,
        ):
            self.responses(status(), *upload)
            with self.assertRaises(RuntimeError):
                store.release(package(), True)
        self.assertFalse(any(c.args[1].endswith(":publish") for c in self.api.request.call_args_list))

    def test_publish_warning_reports_only_codes_in_public_logs(self):
        self.responses(status(), {"uploadState": "SUCCEEDED", "crxVersion": "0.16.0"})
        failure = BytesIO(json.dumps({"error": {
            "status": "FAILED_PRECONDITION", "message": "private",
            "details": [{"warnings": [{"reason": "CHECK_LISTING", "description": "private"}]}],
        }}).encode())
        failure.status = 400
        self.api.getresponse.side_effect = [self.api.getresponse(), self.api.getresponse(), failure]
        with self.assertRaisesRegex(RuntimeError, "400 FAILED_PRECONDITION CHECK_LISTING") as error:
            store.release(package(), True)
        self.assertNotIn("private", str(error.exception))
        self.assertEqual(self.api.request.call_count, 3)

    def test_no_retry_after_ambiguous_upload_failure(self):
        self.responses(status())
        success = self.api.getresponse()
        self.api.getresponse.side_effect = [success, TimeoutError()]
        with self.assertRaises(TimeoutError):
            store.release(package(), True)
        self.assertEqual(self.api.request.call_count, 2)
