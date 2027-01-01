"""One shared model. There is no card, deck, seat or leader vocabulary."""
import torch
from torch import nn

from positions import ACTION, AST, FULL, LAYOUT

D, HEADS, FF = 128, 4, 320
ARCH = "entity-128x2-v1"
OPENING_PRIOR = "setup-shrinkage-v1"


def opening_logits(value, entities):
    """Shrink the signed score toward even odds while retaining the draw mass.

    In the training corpus, mean |Q| at setup was about a fifth of its
    late-game level. Use that prior only on the global setup flag (slot 6).
    Preserve the logits verbatim during play and regroup.
    """
    win, draw, loss = value.float().softmax(1).split(1, dim=1)
    shift = (win - loss) * .4
    adjusted = torch.cat((win - shift, draw, loss + shift), dim=1).clamp_min(1e-20).log()
    return torch.where(entities[:, 0, 6:7] > .5, adjusted, value)


class Block(nn.Module):
    def __init__(self):
        super().__init__()
        self.norm = nn.LayerNorm(D)
        self.qkv = nn.Linear(D, 3 * D)
        self.mix = nn.Linear(D, D)
        self.ff = nn.Sequential(nn.LayerNorm(D), nn.Linear(D, FF), nn.GELU(), nn.Linear(FF, D))

    def forward(self, x, bias):
        b, n = x.shape[:2]
        q, k, v = self.qkv(self.norm(x)).view(b, n, 3, HEADS, D//HEADS).permute(2, 0, 3, 1, 4).unbind(0)
        weights = ((q @ k.transpose(-2, -1)) * (D//HEADS)**-0.5 + bias).softmax(-1)
        x = x + self.mix((weights @ v).transpose(1, 2).reshape(b, n, D))
        return x + self.ff(x)


class CardNet(nn.Module):
    def __init__(self, variant):
        super().__init__()
        self.variant = variant
        self.opening_prior = False
        self.project = nn.Linear(AST, D)
        self.relation = nn.Embedding(LAYOUT["relations"], HEADS)
        nn.init.normal_(self.relation.weight, std=0.1)
        self.layers = nn.ModuleList([Block(), Block()])
        self.out = nn.LayerNorm(D)
        self.policy = nn.Sequential(nn.Linear(ACTION + D*4, 256), nn.GELU(), nn.Linear(256, 128),
                                    nn.GELU(), nn.Linear(128, 1))
        self.pool = nn.Sequential(nn.Linear(D*5, 384), nn.GELU(), nn.Linear(384, 160), nn.GELU())
        self.wdl = nn.Linear(160, 3)
        self.aux = nn.Linear(160, 3)
        # With the same seed both variants start with identical shared weights.
        if variant == "B":
            extended = nn.Linear(FULL, D)
            with torch.no_grad():
                extended.weight[:, :AST].copy_(self.project.weight)
                extended.weight[:, AST:].mul_(2)
                extended.bias.copy_(self.project.bias)
            self.project = extended
        elif variant != "A":
            raise ValueError("Expected A or B")

    def forward(self, entities, relations, actions, links, picks):
        valid = entities[:, :, 0]
        bias = self.relation(relations.long()).permute(0, 3, 1, 2)
        bias = bias + (valid[:, None, None, :] - 1) * 10000
        x = self.project(entities)
        for layer in self.layers:
            x = layer(x, bias)
        x = self.out(x)
        b, a = actions.shape[:2]
        refs = links.long().reshape(b, a*2, 1).expand(-1, -1, D)
        endpoints = torch.gather(x, 1, refs).reshape(b, a, D*2)
        global_state = x[:, :1].expand(-1, a, -1)
        candidates = torch.cat((actions, endpoints, picks @ x, global_state), dim=-1)
        policy = self.policy(candidates).squeeze(-1).masked_fill(actions[:, :, 0] == 0, -10000)
        pooled = (x * valid.unsqueeze(-1)).sum(1) / valid.sum(1, keepdim=True)
        context = self.pool(torch.cat((x[:, :4].reshape(b, 4*D), pooled), dim=1))
        value = self.wdl(context)  # win, draw, loss for the chooser
        if self.opening_prior and not self.training:
            value = opening_logits(value, entities)
        outputs = (policy, value)
        if self.training:
            return (*outputs, self.aux(context))
        return outputs
