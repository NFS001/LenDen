from base64 import b64encode, b64decode
from io import BytesIO
from PIL import Image
import pytest
from test_feature1_verification import register_account, login_headers
from test_workflows import driver_login, login


def sample():
    buffer = BytesIO()
    Image.new("RGB", (460,280), "green").save(buffer, "PNG")
    return b64encode(buffer.getvalue()).decode("ascii")


@pytest.mark.parametrize("role", ["supplier", "retailer"])
def test_private_photo_registration_and_change(demo, role):
    client = demo[0]
    fields = dict(account_type=role, tin="123456789012")
    assert register_account(client, profile_photo="bad", **fields).status_code == 422
    result = register_account(client, profile_photo=sample(), **fields)
    assert result.status_code == 201 and "profile_photo" not in result.json()
    auth = login_headers(client, "fresh.mart@example.com", "StrongPassword123!")
    path = "/account/profile"
    assert client.get(path).status_code == 401
    response = client.get(path, headers=auth)
    assert "no-store" in response.headers["cache-control"]
    image = Image.open(BytesIO(b64decode(response.json()["photo"])))
    assert image.format == "JPEG" and image.size == (256,256)
    assert client.get(path, headers=login(demo, "supplier-a")).json()["photo"] is None
    assert client.put(path, headers=auth, json={"photo":None}).json()["photo"] is None
    assert client.put(path, headers=auth, json={"photo":sample()}).json()["photo"]


def test_driver_photo_separate_from_business(demo):
    client = demo[0]
    auth = driver_login(demo)
    path = "/driver/profile"
    assert client.get(path, headers=login(demo, "supplier-a")).status_code == 401
    assert client.get("/account/profile",headers=auth).status_code == 401
    assert client.put(path,headers=auth,json={"photo":sample()}).status_code == 200
    assert client.get(path,headers=auth).json()["photo"]
    assert client.get(path,headers=driver_login(demo,2)).json()["photo"] is None
    assert client.put(path,headers=auth,json={"photo":None}).json()["photo"] is None
