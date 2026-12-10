"""Application configuration and local data paths."""

from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = PROJECT_ROOT / "data"
DB_PATH = DATA_DIR / "emailbuddy.db"
SECRET_KEY_PATH = DATA_DIR / "secret.key"

DEFAULT_SYNC_DAYS = 7
DEFAULT_AI_BASE_URL = "https://api.deepseek.com/v1"
DEFAULT_AI_MODEL = "deepseek-chat"
DEFAULT_USER_PREFERENCE = (
    "我是一名高校学生，重点关注：校园活动、学术讲座、竞赛/黑客松、实习与宣讲机会、"
    "导师邮件、课程作业与截止日期（DDL）、教务/奖学金/补助通知、个人账单提醒；"
    "请将验证码、营销广告、无实质内容的平台自动推送归入「已过滤噪音」。"
)


def ensure_data_dir() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
