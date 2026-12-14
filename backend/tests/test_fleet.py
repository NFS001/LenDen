from datetime import timedelta

from app.services.fleet import today, suggest
from test_feature1_verification import create_admin, login_headers, VALID_PDF
from test_workflows import login, place, fulfil_payload


def test_driver_registration_and_dispatch(demo, tmp_path, monkeypatch):
    client, engine, password = demo
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path))
    owner, other = login(demo, "supplier-a"), login(demo, "supplier-b")
    create_admin(engine, password)
    admin = login_headers(client, "admin@demo.lenden.invalid", password)
    phone = {"phone": "01712345678"}
    path = "/supplier/drivers/invite"
    invitation = client.post(path, headers=owner, json=phone).json()
    assert client.post(path, headers=owner, json=phone).status_code == 429
    data = dict(name="Test Driver", invite=invitation["invite"], password=password,
                licence="DHA-112233", vehicle="Pickup", plate="DHA-3291", capacity=12,
                expires=str(today()+timedelta(days=30)))

    def apply(body, file=VALID_PDF):
        return client.post("/driver/register", data=body, files={"licence_file": ("card.pdf", file)})

    assert apply(dict(data, password="short")).status_code == 422
    assert apply(dict(data, expires="2000-01-01")).status_code == 422
    assert apply(data, b"fake").status_code == 415
    assert apply(data).status_code == 201
    assert apply(data).status_code == 401
    queue = client.get("/admin/drivers", headers=admin).json()
    key = queue[0]["id"]
    url = f"/admin/drivers/{key}"
    assert client.get(url+"/licence", headers=owner).status_code == 403
    assert client.get(url+"/licence", headers=admin).content == VALID_PDF
    path = "/supplier/delivery-plans"

    def snapshot(headers=owner):
        return client.get(path+"/suggestions", headers=headers).json()

    assert all(d["id"] != key for d in snapshot(other)["drivers"])
    assert all(r["driver_id"] != key for r in snapshot()["routes"])
    assert client.post(url+"/review", headers=admin, json={"approve": True}).status_code == 200
    route = snapshot()["routes"][0]
    assert route["driver_id"] == key
    plan = dict(area=route["area"], delivery_date=route["date"], driver_id=key, capacity_packs=12,
                stops=[{"order_id": i} for i in route["order_ids"]])
    toggle = f"/supplier/drivers/{key}/availability"
    assert client.put(toggle, headers=other, json={"available": False}).status_code == 404
    client.put(toggle, headers=owner, json={"available": False})
    assert client.post(path, headers=owner, json=plan).status_code == 409
    client.put(toggle, headers=owner, json={"available": True})
    assert client.post(path, headers=owner, json=dict(plan, capacity_packs=13)).status_code == 422
    saved = client.post(path, headers=owner, json=plan).json()
    assert saved["driver_reference"] == "Test Driver"
    url = f"{path}/{saved['id']}"
    assert client.post(url+"/driver-access", headers=owner).status_code == 404
    assert client.post(url+"/driver-otp", headers=owner).status_code == 404
    assert client.post("/driver/login", json={"phone":phone["phone"],"password":password}).status_code == 200
    assert saved["notification"]=="in_app"
    order = place(demo, login(demo, "retailer-a"), "DEMO-LIME", 2)
    payload = dict(fulfil_payload(order, 2), expected_delivery=route["date"])
    assert client.post(f"/supplier/orders/{order['id']}/fulfilment", headers=owner, json=payload).status_code == 200
    clash = client.post(path, headers=owner, json=dict(plan, stops=[{"order_id":order["id"]}]))
    assert clash.status_code == 409 and "already booked" in clash.text


def test_nearby_groups_respect_day_area_and_size():
    day = today()+timedelta(days=1)
    orders = [dict(order_id=i, packs=p, latitude=lat, longitude=90.4, area=a,
                   expected_delivery=day+timedelta(days=delay))
              for i,p,lat,a,delay in [(1,4,23.8,"Dhaka",0),(2,3,23.802,"Dhaka",0),
                (3,2,23.803,"Dhaka",0),(4,1,24.2,"Dhaka",0),(5,2,23.81,"Mirpur",0),
                (6,1,23.8,"Dhaka",1),(7,3,None,"Dhaka",0)]]
    drivers = [dict(id=i, capacity=c, available=True, booked=[], expires=day+timedelta(days=10),
                    status="approved") for i,c in [(1,3),(2,7),(3,2),(4,2)]]
    routes = suggest(orders, drivers)
    assert routes[0]["order_ids"] == [1,2] and routes[0]["driver_id"] == 2
    assert [r["order_ids"] for r in routes[1:]] == [[3],[4],[5],[6]]
    assert len({(r["driver_id"],r["date"]) for r in routes}) == len(routes)



def test_production_driver_login_and_private_review(demo, monkeypatch, tmp_path):
    from sqlalchemy import select
    from sqlalchemy.orm import Session
    from app.models.core import Business
    from app.models.routing import FleetDriver, DeliveryPlan

    client, engine, password = demo
    create_admin(engine, password)
    admin = login_headers(client, "admin@demo.lenden.invalid", password)
    with Session(engine) as db, db.begin():
        supplier = db.scalar(select(Business).filter_by(email="supplier-a@demo.lenden.invalid"))
        supplier.registration_mode = "production"
        supplier_id = supplier.id
    monkeypatch.setenv("LENDEN_ENV", "production")
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path))
    sms = []
    for module in ("fleet", "routing"):
        monkeypatch.setattr("app.controllers."+module+".send_sms", lambda phone, msg:sms.append((phone,msg)))
    owner = login_headers(client, "supplier-a@demo.lenden.invalid", password)
    invite = client.post("/supplier/drivers/invite", headers=owner, json={"phone":"01723456789"}).json()
    assert invite["invite"] is None and sms[0][0] == "+8801723456789"
    data = dict(invite=sms[0][1].split()[3].rstrip("."), password=password, name="Sample Driver",
                licence="TEST-001", plate="DHA-123", capacity=20, vehicle="Truck", expires=str(today()+timedelta(days=12)))
    def register(payload):
        return client.post("/driver/register",data=payload,files={"licence_file":("file.pdf",VALID_PDF)})
    assert register(data).status_code == 201
    key = client.get("/admin/drivers", headers=admin).json()[0]["id"]
    url = f"/admin/drivers/{key}"
    assert client.get(url+"/licence", headers=admin).status_code == 200
    assert client.post(url+"/review",headers=admin,json={"approve":True}).status_code == 200
    from app.controllers.routing import publish
    with Session(engine,expire_on_commit=False) as db:
        driver = db.get(FleetDriver,key)
        plan = DeliveryPlan(supplier_id=supplier_id, driver_id=key, driver_reference=driver.name, area="Dhaka",
                            delivery_date=today(), capacity_packs=20,start_lat=23,start_lng=90)
        db.add(plan)
        assert publish(db,plan,driver).notification == "sent"
        assert "route assigned" in sms[-1][1] and sms[-1][0] == "+8801723456789"
        monkeypatch.setattr("app.controllers.routing.send_sms", lambda *_: (_ for _ in ()).throw(OSError()))
        assert publish(db,plan,driver).notification == "sms_failed"
    creds = dict(phone="01723456789", password=password)
    assert client.post("/driver/login",json=creds).status_code==200
    for _ in range(5):
        assert client.post("/driver/login",json=dict(creds,password="wrong")).status_code==401
    assert client.post("/driver/login",json=creds).status_code==401


def test_invite_replay_rejection_and_reapplication(demo, tmp_path, monkeypatch):
    from sqlalchemy import select
    from sqlalchemy.orm import Session
    from app.models.routing import FleetDriver
    client, engine, password = demo
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path))
    owner = login(demo, "supplier-a")
    create_admin(engine, password)
    admin = login_headers(client, "admin@demo.lenden.invalid", password)
    def invite(number):
        return client.post("/supplier/drivers/invite",headers=owner,json={"phone":number}).json()
    def submit(inv):
        return client.post("/driver/register", data=dict(invite=inv["invite"],password=password, name="Test Driver",
            licence="L-12345", plate="K-00003", vehicle="Pickup", capacity=25, expires=str(today()+timedelta(days=30))),
            files={"licence_file":("sample.pdf", VALID_PDF)})
    new = invite("01723456781")
    assert submit(new).status_code == 201
    assert submit(new).status_code == 401
    item = client.get("/admin/drivers",headers=admin).json()[0]
    url = f"/admin/drivers/{item['id']}/review"
    assert client.post(url,headers=admin,json={"approve":False}).status_code == 422
    assert client.post(url,headers=admin,json={"approve":False,"reason":"Missing page"}).status_code == 200
    assert client.post(url,headers=admin,json={"approve":True}).status_code == 404
    with Session(engine) as db, db.begin():
        row = db.scalar(select(FleetDriver).filter_by(id=item["id"]))
        row.invited_at -= timedelta(hours=1)
    retry = invite("01723456781")
    assert submit(retry).status_code == 201


def test_shop_only_optimizer_shortens_detour_and_respects_priority(monkeypatch):
    from types import SimpleNamespace
    from app.services.routing import optimize, distance
    monkeypatch.delenv("OSRM_BASE_URL", raising=False)
    stops = [SimpleNamespace(order_id=i, latitude=23.8, longitude=lng, priority=False)
             for i, lng in enumerate([90.40, 90.44, 90.41], 1)]
    plan = SimpleNamespace(stops=stops)
    def length(items):
        return sum(distance(a.latitude,a.longitude,b) for a,b in zip(items,items[1:]))
    optimize(plan)
    route = sorted(stops, key=lambda s:s.sequence)
    assert length(route) < length(stops)
    assert route[1].order_id == 3
    stops[2].priority = True
    optimize(plan)
    assert stops[2].sequence == 1
    assert plan.start_lng == stops[2].longitude


def test_existing_driver_sets_first_password_using_private_invite(demo):
    from sqlalchemy.orm import Session
    from app.models.routing import FleetDriver
    client, engine, password = demo
    owner = login(demo, "supplier-a")
    with Session(engine) as db, db.begin():
        row = db.get(FleetDriver, 1)
        row.password_hash = None
        row.invited_at -= timedelta(days=1)
        phone = row.phone
    creds = dict(phone=phone, password=password)
    assert client.post("/driver/login",json=creds).status_code == 401
    invitation = client.post("/supplier/drivers/invite",headers=owner,json={"phone":phone}).json()
    assert invitation["activation"] is True
    data = dict(invite=invitation["invite"], password=password)
    assert client.post("/driver/activate",json=data).status_code == 200
    assert client.post("/driver/activate",json=data).status_code == 401
    assert client.post("/driver/login",json=creds).status_code == 200
