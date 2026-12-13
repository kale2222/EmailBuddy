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
    "我是一名计算机/AI方向的高校学生，重点关注：学生活动与社团招募、竞赛/黑客松、实习与求职宣讲、"
    "导师邮件、课程作业与截止日期（DDL）、影响日常生活的紧急校园通知（如封楼/教务/奖学金/补助）；"
    "对常规学术讲座兴趣较低（其中仅计算机/AI/科技行业相关讲座相对值得关注，其他院系如生物/医药/材料类讲座请给低相关度）；"
    "请将已撤回邮件、验证码、营销广告、固定登录/授权/订单回执归入「已过滤噪音」。"
)


def ensure_data_dir() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
