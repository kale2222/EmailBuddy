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
    "请优先关注需要我采取行动或影响个人安排的重要邮件：有明确截止日期的任务与待办、账单/还款/发票等财务事项、"
    "会议/面试/预约等日程安排、需要处理的订单/行程/差旅变更，以及来自真人的一对一重要来信；"
    "工作场景关注审批、报销、合同与薪酬相关通知，学术场景关注课程作业、考试、论文与申请截止日期、导师与教务通知；"
    "与本人明确相关的活动机会保持关注，其余泛泛的资讯类内容给较低相关度；"
    "请将营销广告、促销推送、一次性验证码、已撤回邮件、常规登录/授权/订单等机器回执归入「已过滤噪音」。"
)


def ensure_data_dir() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
