#!/usr/bin/env python3
"""
Сборщик базы преподавателей для ПреподGo (инструмент разработчика, запускается на ПК).

Что делает:
  1. Обходит страницы списка преподавателей сайта (с пагинацией) по CSS-селекторам из конфига.
  2. Для каждого преподавателя достаёт ФИО, кафедру, описание и фото
     (при необходимости заходит на страницу преподавателя).
  3. Приводит фото к квадрату 256x256 (JPEG, base64) и пишет всё в один JSON,
     который приложение импортирует кнопкой в Настройках.

Запуск:
    pip install -r requirements.txt
    python scrape_teachers.py --config scrape_config.json
    python scrape_teachers.py --config scrape_config.json --limit 5 --dry-run   # быстрая проверка селекторов

Результат по умолчанию: ../src/data/teachers_seed.json
"""

import argparse
import base64
import datetime as dt
import io
import json
import sys
import time
from pathlib import Path
from urllib import robotparser
from urllib.parse import urljoin, urlparse

import requests
from bs4 import BeautifulSoup
from PIL import Image, ImageOps

DEFAULT_OUT = Path(__file__).resolve().parent.parent / "src" / "data" / "teachers_seed.json"
PHOTO_SIZE = 256


def log(msg: str) -> None:
    print(msg, file=sys.stderr)


class Fetcher:
    """requests с задержкой между запросами, User-Agent и проверкой robots.txt."""

    def __init__(self, user_agent: str, delay: float, respect_robots: bool):
        self.session = requests.Session()
        self.session.headers["User-Agent"] = user_agent
        self.user_agent = user_agent
        self.delay = delay
        self.respect_robots = respect_robots
        self._robots: dict[str, robotparser.RobotFileParser | None] = {}
        self._last = 0.0

    def allowed(self, url: str) -> bool:
        if not self.respect_robots:
            return True
        parts = urlparse(url)
        origin = f"{parts.scheme}://{parts.netloc}"
        if origin not in self._robots:
            rp = robotparser.RobotFileParser()
            try:
                resp = self.session.get(origin + "/robots.txt", timeout=15)
                if resp.status_code == 200:
                    rp.parse(resp.text.splitlines())
                    self._robots[origin] = rp
                else:
                    self._robots[origin] = None  # robots.txt нет — ограничений нет
            except requests.RequestException:
                self._robots[origin] = None
        rp = self._robots[origin]
        return True if rp is None else rp.can_fetch(self.user_agent, url)

    def _wait(self) -> None:
        gap = time.time() - self._last
        if gap < self.delay:
            time.sleep(self.delay - gap)
        self._last = time.time()

    def get(self, url: str) -> requests.Response | None:
        if not self.allowed(url):
            log(f"  [robots.txt запрещает] {url}")
            return None
        self._wait()
        try:
            resp = self.session.get(url, timeout=30)
            resp.raise_for_status()
            return resp
        except requests.RequestException as exc:
            log(f"  [ошибка запроса] {url}: {exc}")
            return None


def clean(text: str | None) -> str:
    return " ".join((text or "").split())


def pick_text(root, selector: str | None) -> str:
    if not selector:
        return ""
    el = root.select_one(selector)
    return clean(el.get_text(" ")) if el else ""


def pick_attr(root, selector: str | None, attrs: list[str], base_url: str) -> str:
    """Берёт первый непустой атрибут из attrs у элемента по селектору (или у самого root)."""
    el = root.select_one(selector) if selector else root
    if el is None:
        return ""
    for attr in attrs:
        value = el.get(attr)
        if value:
            # srcset: берём первый адрес
            value = value.split(",")[0].strip().split(" ")[0]
            return urljoin(base_url, value)
    return ""


def to_square_base64(data: bytes) -> str | None:
    """Квадрат 256x256: для портретов берём верхнюю часть кадра (там лицо)."""
    try:
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    except Exception:
        return None
    w, h = img.size
    if w < 32 or h < 32:
        return None
    if h > w:
        top = int((h - w) * 0.1)
        box = (0, top, w, top + w)
    else:
        left = (w - h) // 2
        box = (left, 0, left + h, h)
    img = img.crop(box).resize((PHOTO_SIZE, PHOTO_SIZE), Image.LANCZOS)
    out = io.BytesIO()
    img.save(out, format="JPEG", quality=85)
    return base64.b64encode(out.getvalue()).decode("ascii")


# Страницы передаём в BeautifulSoup как bytes: он сам определит кодировку (meta charset / utf-8),
# в отличие от resp.text, который при отсутствии заголовка charset портит кириллицу.
def parse_list_page(html: bytes | str, page_url: str, cfg: dict) -> list[dict]:
    soup = BeautifulSoup(html, "html.parser")
    fields = cfg["fields"]
    attrs = cfg.get("photo_attr", ["src", "data-src"])
    items = []
    for el in soup.select(cfg["item_selector"]):
        link_el = el.select_one(fields["detail_link"]) if fields.get("detail_link") else None
        items.append(
            {
                "fullName": pick_text(el, fields.get("name")),
                "department": pick_text(el, fields.get("department")) or cfg.get("default_department", ""),
                "description": pick_text(el, fields.get("description")),
                "photoUrl": pick_attr(el, fields.get("photo"), attrs, page_url) if fields.get("photo") else "",
                "sourceUrl": urljoin(page_url, link_el["href"]) if link_el and link_el.get("href") else page_url,
            }
        )
    return items


def enrich_from_detail(item: dict, html: bytes | str, cfg: dict) -> None:
    detail = cfg.get("detail") or {}
    attrs = cfg.get("photo_attr", ["src", "data-src"])
    soup = BeautifulSoup(html, "html.parser")
    if detail.get("name") and (text := pick_text(soup, detail["name"])):
        item["fullName"] = text
    if detail.get("department") and (text := pick_text(soup, detail["department"])):
        item["department"] = text
    if detail.get("description") and (text := pick_text(soup, detail["description"])):
        item["description"] = text
    if detail.get("photo") and (url := pick_attr(soup, detail["photo"], attrs, item["sourceUrl"])):
        item["photoUrl"] = url


def next_page_url(html: bytes | str, page_url: str, selector: str | None) -> str | None:
    if not selector:
        return None
    el = BeautifulSoup(html, "html.parser").select_one(selector)
    href = el.get("href") if el else None
    return urljoin(page_url, href) if href else None


def main() -> int:
    ap = argparse.ArgumentParser(description="Сборщик базы преподавателей для ПреподGo")
    ap.add_argument("--config", required=True, help="JSON-конфиг с селекторами")
    ap.add_argument("--out", default=str(DEFAULT_OUT), help="куда писать JSON")
    ap.add_argument("--limit", type=int, default=0, help="остановиться после N преподавателей (для проверки)")
    ap.add_argument("--no-photos", action="store_true", help="не скачивать фото")
    ap.add_argument("--dry-run", action="store_true", help="ничего не писать, только показать первых найденных")
    args = ap.parse_args()

    cfg = json.loads(Path(args.config).read_text(encoding="utf-8"))
    fetcher = Fetcher(
        user_agent=cfg.get("user_agent", "PrepodGoStudentProject/0.1"),
        delay=float(cfg.get("delay_seconds", 1.0)),
        respect_robots=bool(cfg.get("respect_robots", True)),
    )

    pagination = cfg.get("pagination") or {}
    max_pages = int(pagination.get("max_pages", 1))
    teachers: list[dict] = []
    seen_names: set[str] = set()
    seen_pages: set[str] = set()

    for start in cfg["start_urls"]:
        url: str | None = start
        pages = 0
        while url and url not in seen_pages and pages < max_pages:
            seen_pages.add(url)
            pages += 1
            log(f"Страница {pages}: {url}")
            resp = fetcher.get(url)
            if resp is None:
                break
            for item in parse_list_page(resp.content, url, cfg):
                if args.limit and len(teachers) >= args.limit:
                    break
                if cfg.get("detail") and item["sourceUrl"] != url:
                    detail_resp = fetcher.get(item["sourceUrl"])
                    if detail_resp is not None:
                        enrich_from_detail(item, detail_resp.content, cfg)
                key = item["fullName"].lower()
                if not key or key in seen_names:
                    continue
                seen_names.add(key)
                teachers.append(item)
            if args.limit and len(teachers) >= args.limit:
                break
            url = next_page_url(resp.content, url, pagination.get("next_selector"))
        if args.limit and len(teachers) >= args.limit:
            break

    log(f"Найдено преподавателей: {len(teachers)}")

    if not args.no_photos and not args.dry_run:
        for i, item in enumerate(teachers, 1):
            item["photoBase64"] = None
            if item["photoUrl"]:
                resp = fetcher.get(item["photoUrl"])
                if resp is not None:
                    item["photoBase64"] = to_square_base64(resp.content)
            log(f"  фото {i}/{len(teachers)}: {'ok' if item['photoBase64'] else 'нет'}  {item['fullName']}")

    result_teachers = [
        {
            "fullName": t["fullName"],
            "department": t["department"],
            "description": t["description"],
            "photoBase64": t.get("photoBase64"),
            "sourceUrl": t["sourceUrl"],
        }
        for t in teachers
    ]
    bundle = {
        "version": 1,
        "source": cfg["start_urls"][0],
        "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "teachers": result_teachers,
    }

    if args.dry_run:
        preview = [{k: (v[:60] if isinstance(v, str) else v) for k, v in t.items() if k != "photoBase64"} for t in result_teachers[:5]]
        print(json.dumps(preview, ensure_ascii=False, indent=2))
        return 0

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(bundle, ensure_ascii=False), encoding="utf-8")
    with_photo = sum(1 for t in result_teachers if t["photoBase64"])
    log(f"Готово: {len(result_teachers)} записей, с фото: {with_photo}. Файл: {out} ({out.stat().st_size // 1024} КБ)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
